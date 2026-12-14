import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Effect } from 'effect';
import { pluginPackageSource } from '../core/plugin-files';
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

/** `<project>/<agent folder>/skills/<name>` written by `rulesync generate` from `.rulesync/skills/<name>`. */
function generatedByRulesync(path: string): boolean {
  const project = dirname(dirname(dirname(path)));
  return (
    basename(dirname(path)) === 'skills' &&
    basename(dirname(dirname(path))) !== '.rulesync' &&
    existsSync(join(project, '.rulesync', 'skills', basename(path), 'SKILL.md'))
  );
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
  const byFolder = new Map<string, UpdateFolder>();
  const byPath = new Map<string, UpdateFolder>();
  for (const [i, copy] of copies.entries()) {
    const path = paths[i] ?? copy.install.path;
    const folder: UpdateFolder = byFolder.get(path) ?? {
      path,
      copies: [],
      conflicting: !paths[i],
      managed:
        copy.group.kind === 'skill' &&
        (Boolean(pluginPackageSource(path)) ||
          /\/(?:builtin|bundled)\//.test(path.replaceAll('\\', '/')) ||
          generatedByRulesync(path)),
    };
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
