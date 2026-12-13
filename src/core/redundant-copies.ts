import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import type { Installation } from './model';
import { planFile } from './plan-limits';
import { inside } from './safety';
import type { Store } from './store';

const MAX_COPY_FILES = 500;

export interface CopyRemoval {
  files: { path: string; bytes: Buffer; mode: number }[];
  /** Project-relative folders of the copy, deepest first. */
  directories: string[];
}

async function tree(root: string): Promise<{ files: Map<string, string>; directories: string[] }> {
  const files = new Map<string, string>();
  const directories: string[] = [];
  async function walk(folder: string): Promise<void> {
    directories.push(folder);
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, item.name);
      if (item.isDirectory()) await walk(path);
      else if (item.isFile()) files.set(relative(root, path), path);
      else throw new Error(`${basename(root)} contains a link or special file; remove it by hand.`);
      if (files.size > MAX_COPY_FILES)
        throw new Error(`${basename(root)} has more than ${MAX_COPY_FILES} files.`);
    }
  }
  await walk(root);
  return { files, directories };
}

async function sameTree(local: Map<string, string>, globalPath: string): Promise<boolean> {
  const global = await tree(await realpath(globalPath)).catch(() => undefined);
  if (!global || global.files.size !== local.size) return false;
  for (const [name, path] of local) {
    const other = global.files.get(name);
    if (!other) return false;
    const [mine, theirs] = await Promise.all([planFile(path), planFile(other)]);
    if (!mine || !theirs || !mine.equals(theirs)) return false;
  }
  return true;
}

/** Why a project Skill folder cannot be removed as a plain copy; undefined when it can. */
export async function copyBlocker(
  installations: Installation[],
  projectId: string,
  copyPath: string,
): Promise<string | undefined> {
  if (!(await lstat(copyPath).catch(() => undefined))?.isDirectory())
    return `${basename(copyPath)} is a link, not a copy; remove it by hand.`;
  const canonical = await realpath(copyPath);
  for (const item of installations) {
    if (item.projectId !== projectId || item.path === copyPath) continue;
    if (!(await lstat(item.path).catch(() => undefined))?.isSymbolicLink()) continue;
    if ((await realpath(item.path).catch(() => undefined)) === canonical)
      return `${item.path.split('/').slice(-3).join('/')} links to ${basename(copyPath)}; removing the copy would break it.`;
  }
}

/** Files of a project Skill copy that is byte-identical to a global copy for the same agent. */
export async function redundantCopy(
  store: Store,
  projectPath: string,
  projectId: string,
  copyPath: string,
): Promise<CopyRemoval> {
  const installations = store.installations();
  const local = installations.find(
    (item) => item.path === copyPath && item.scope === 'project' && item.projectId === projectId,
  );
  if (!local || !inside(projectPath, copyPath) || copyPath === projectPath)
    throw new Error(`Not a Skill copy in this project: ${basename(copyPath)}`);
  const blocker = await copyBlocker(installations, projectId, copyPath);
  if (blocker) throw new Error(blocker);
  const { files, directories } = await tree(copyPath);
  const globals = installations.filter(
    (item) =>
      item.scope === 'global' &&
      item.provider === local.provider &&
      basename(item.path) === basename(copyPath),
  );
  for (const global of globals)
    if (await sameTree(files, global.path))
      return {
        files: await Promise.all(
          [...files.values()].map(async (path) => ({
            path: relative(projectPath, path),
            bytes: (await planFile(path))!,
            mode: (await lstat(path)).mode & 0o777,
          })),
        ),
        directories: directories.reverse().map((folder) => relative(projectPath, folder)),
      };
  throw new Error(`${basename(copyPath)} no longer matches its global copy; it was left in place.`);
}
