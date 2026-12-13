import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import type { Installation } from './model';
import { MAX_PLAN_BYTES, planFile } from './plan-limits';
import { hash, inside, safeRelative } from './safety';
import type { Store } from './store';

const MAX_COPY_FILES = 500;
export const COPY_REMOVAL = 'Remove a project copy identical to the global one';

/** A global folder the plan relies on, with each file's hash at planning time as name/hash pairs. */
export interface KeptGlobal {
  path: string;
  files: [string, string][];
}

export interface CopyRemoval {
  files: { path: string; bytes: Buffer; mode: number }[];
  /** Project-relative folders of the copy with their modes, deepest first. */
  directories: { path: string; mode: number }[];
  kept: KeptGlobal;
}

const portable = (path: string) => path.split(sep).join('/');

async function tree(
  root: string,
): Promise<{ files: Map<string, string>; directories: { path: string; mode: number }[] }> {
  const files = new Map<string, string>();
  const directories: { path: string; mode: number }[] = [];
  async function walk(folder: string): Promise<void> {
    directories.push({ path: folder, mode: (await lstat(folder)).mode & 0o777 });
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, item.name);
      if (item.isDirectory()) await walk(path);
      else if (item.isFile()) files.set(portable(relative(root, path)), path);
      else throw new Error(`${basename(root)} contains a link or special file; remove it by hand.`);
      if (files.size > MAX_COPY_FILES)
        throw new Error(`${basename(root)} has more than ${MAX_COPY_FILES} files.`);
    }
  }
  await walk(root);
  return { files, directories };
}

/** A real folder (not a link) whose canonical path neither contains nor sits inside `other`. */
async function separateFolder(path: string, other: string): Promise<boolean> {
  if (!(await lstat(path).catch(() => undefined))?.isDirectory()) return false;
  const [mine, theirs] = await Promise.all([realpath(path), realpath(other)]);
  return !inside(mine, theirs) && !inside(theirs, mine);
}

/** Content hash plus whether the file is executable, so a lost `x` bit is a difference. */
function fingerprint(bytes: Uint8Array, mode: number): string {
  return `${hash(bytes)}${mode & 0o111 ? 'x' : '-'}`;
}

async function hashes(path: string): Promise<Map<string, string> | undefined> {
  const { files } = await tree(path).catch(() => ({ files: undefined }));
  if (!files) return undefined;
  const result = new Map<string, string>();
  for (const [name, file] of files) {
    const bytes = await planFile(file);
    if (!bytes) return undefined;
    result.set(name, fingerprint(bytes, (await lstat(file)).mode));
  }
  return result;
}

function sameHashes(left: Map<string, string>, right: Map<string, string>): boolean {
  if (left.size !== right.size) return false;
  for (const [name, value] of left) if (right.get(name) !== value) return false;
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
    if (item.path === copyPath) continue;
    if (item.scope !== 'global' && item.projectId !== projectId) continue;
    if (!(await lstat(item.path).catch(() => undefined))?.isSymbolicLink()) continue;
    const target = await realpath(item.path).catch(() => undefined);
    if (target && inside(canonical, target))
      return `${item.path.split('/').slice(-3).join('/')} links to ${basename(copyPath)}; removing the copy would break it.`;
  }
}

/** Global copies of the same Skill and agent that are real folders apart from the project copy. */
async function globalCandidates(
  installations: Installation[],
  local: Installation,
): Promise<string[]> {
  const found: string[] = [];
  for (const item of installations)
    if (
      item.scope === 'global' &&
      item.provider === local.provider &&
      basename(item.path) === basename(local.path) &&
      (await separateFolder(item.path, local.path).catch(() => false))
    )
      found.push(item.path);
  return found;
}

/** True when the Library has a global copy that could stand in for this project copy. */
export async function hasGlobalCopy(
  installations: Installation[],
  local: Installation,
): Promise<boolean> {
  return (await globalCandidates(installations, local)).length > 0;
}

/** Files of a project Skill copy that is byte-identical to a separate global copy for the same agent. */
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
  const projectRelative = (path: string) => {
    const value = portable(relative(projectPath, path));
    try {
      return safeRelative(value);
    } catch {
      throw new Error(`${basename(copyPath)} has a path Rigshelf cannot remove: ${value}`);
    }
  };
  const folders = directories
    .reverse()
    .map((folder) => ({ path: projectRelative(folder.path), mode: folder.mode }));
  const buffers = new Map<string, { bytes: Buffer; mode: number }>();
  const mine = new Map<string, string>();
  let total = 0;
  for (const [name, path] of files) {
    const bytes = await planFile(path);
    if (!bytes) throw new Error(`${basename(copyPath)} changed while it was compared.`);
    total += bytes.length;
    if (total > MAX_PLAN_BYTES) throw new Error(`${basename(copyPath)} is too large to compare.`);
    const mode = (await lstat(path)).mode & 0o777;
    buffers.set(name, { bytes, mode });
    mine.set(name, fingerprint(bytes, mode));
  }
  for (const global of await globalCandidates(installations, local)) {
    if (!(await separateFolder(global, projectPath))) continue;
    const theirs = await hashes(global);
    if (!theirs || !sameHashes(mine, theirs)) continue;
    const removal: CopyRemoval = {
      files: [],
      directories: folders,
      kept: { path: global, files: [...theirs] },
    };
    for (const [name, path] of files) {
      const file = buffers.get(name);
      if (file) removal.files.push({ path: projectRelative(path), ...file });
    }
    return removal;
  }
  throw new Error(`${basename(copyPath)} no longer matches its global copy; it was left in place.`);
}

/** Refuses to apply when a global copy the plan relies on changed or became a link. */
export async function verifyKeptGlobals(kept: KeptGlobal[], projectPath: string): Promise<void> {
  for (const global of kept) {
    const separate = await separateFolder(global.path, projectPath).catch(() => false);
    const current = separate ? await hashes(global.path) : undefined;
    if (!current || !sameHashes(current, new Map(global.files)))
      throw new Error(
        `The global copy ${basename(global.path)} changed since planning. Create a new plan.`,
      );
  }
}
