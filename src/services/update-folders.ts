import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Effect } from 'effect';
import { readText } from '../core/detect';
import { pluginPackageSource } from '../core/plugin-files';
import { inside } from '../core/safety';
import { groupState, type InstallStatus, type UpdateGroup } from './update-status';

export interface ObservedInstall {
  group: UpdateGroup;
  install: InstallStatus;
}

export interface UpdateFolder {
  path: string;
  copies: ObservedInstall[];
  conflicting: boolean;
  managed: boolean;
}

const MAX_SKILL_BYTES = 512 * 1024;
type Reads = Map<string, Promise<string | undefined>>;

/** SKILL.md instructions without frontmatter, BOM or line-ending differences; read once per path. */
function instructions(path: string, reads: Reads): Promise<string | undefined> {
  let read = reads.get(path);
  if (!read) {
    read = readText(path, MAX_SKILL_BYTES)
      .catch(() => undefined)
      .then((text) =>
        text
          ?.replace(/^\uFEFF/, '')
          .replace(/\r\n?/g, '\n')
          .replace(/^---\n[\s\S]*?\n---\n/, '')
          .trim(),
      );
    reads.set(path, read);
  }
  return read;
}

/**
 * Anything inside a `.rulesync` folder, or a copy `rulesync generate` wrote: it sits in
 * `<root>/<agent folder>/skills/<name>` (or under the home folder for global output) and carries
 * the instructions of `<root>/.rulesync/skills/<name>` unchanged.
 */
async function rulesyncOwned(path: string, reads: Reads): Promise<boolean> {
  const parts = path.split(/[\\/]/).map((part) => part.toLowerCase());
  if (parts.includes('.rulesync')) return true;
  if (parts.at(-2) !== 'skills') return false;
  const roots = new Set([dirname(dirname(dirname(path)))]);
  if (inside(homedir(), path)) roots.add(homedir());
  for (const root of roots) {
    const source = join(root, '.rulesync', 'skills', basename(path), 'SKILL.md');
    if (!(await Bun.file(source).exists())) continue;
    const expected = await instructions(source, reads);
    if (expected !== undefined && expected === (await instructions(join(path, 'SKILL.md'), reads)))
      return true;
  }
  return false;
}

/** Client paths are observations. Only a resolved directory identifies one write target. */
export const resolveUpdateFolders = Effect.fnUntraced(function* (copies: ObservedInstall[]) {
  const paths = yield* Effect.forEach(
    copies,
    ({ group, install }) =>
      group.kind === 'skill'
        ? Effect.promise(() => realpath(install.path).catch(() => undefined))
        : Effect.succeed(install.path),
    { concurrency: 16 },
  );
  const reads: Reads = new Map();
  const byFolder = new Map<string, UpdateFolder>();
  const byPath = new Map<string, UpdateFolder>();
  for (const [i, copy] of copies.entries()) {
    const path = paths[i] ?? copy.install.path;
    const folder: UpdateFolder = byFolder.get(path) ?? {
      path,
      copies: [],
      conflicting: !paths[i],
      managed: false,
    };
    if (copy.group.kind === 'skill' && !folder.managed) {
      const aliases = path === copy.install.path ? [path] : [path, copy.install.path];
      folder.managed =
        Boolean(pluginPackageSource(path)) ||
        /\/(?:builtin|bundled)\//.test(path.replaceAll('\\', '/')) ||
        (yield* Effect.promise(async () => {
          for (const alias of aliases) if (await rulesyncOwned(alias, reads)) return true;
          return false;
        }));
    }
    const first = folder.copies[0];
    if (
      first &&
      (first.group.key !== copy.group.key ||
        first.install.digest !== copy.install.digest ||
        first.install.state !== copy.install.state)
    )
      folder.conflicting = true;
    folder.copies.push(copy);
    byFolder.set(path, folder);
    byPath.set(copy.install.path, folder);
  }
  return byPath;
});

/** Retain the other sources and linked locations of an asset with a pending update. */
export const listUpdateFolders = Effect.fnUntraced(function* (
  all: UpdateGroup[],
  projectId?: string,
) {
  const actionable = all.filter(
    (group) =>
      group.latestId &&
      group.installs.some(
        (install) => install.state !== 'current' && (!projectId || install.projectId === projectId),
      ),
  );
  const familyKey = (group: UpdateGroup) => JSON.stringify([group.kind, group.name]);
  const names = new Set(actionable.map(familyKey));
  const visible = all.filter((group) => names.has(familyKey(group)));
  const folders = yield* resolveUpdateFolders(
    visible.flatMap((group) => group.installs.map((install) => ({ group, install }))),
  );
  const counts = { update: 0, edited: 0, current: 0 };
  for (const group of all)
    for (const install of group.installs)
      if ((!projectId || install.projectId === projectId) && install.state in counts)
        counts[install.state as keyof typeof counts]++;
  const inProject = projectId
    ? new Set(
        visible.flatMap((group) =>
          group.installs
            .filter((install) => install.projectId === projectId)
            .map((install) => folders.get(install.path)!.path),
        ),
      )
    : undefined;
  const rows = visible.flatMap((group) => {
    const installs = group.installs.flatMap((install) => {
      const folder = folders.get(install.path)!;
      if (folder.managed || (inProject && !inProject.has(folder.path))) return [];
      return [{ ...install, folder: folder.path, conflicting: folder.conflicting || undefined }];
    });
    if (!installs.length) return [];
    return [{ ...group, installs, state: groupState({ ...group, installs }) }];
  });
  const pending = new Set(
    rows
      .filter(
        (group) => group.latestId && group.installs.some((install) => install.state !== 'current'),
      )
      .map(familyKey),
  );
  return { groups: rows.filter((group) => pending.has(familyKey(group))), counts };
});
