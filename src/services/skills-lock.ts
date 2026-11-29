import { createHash } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';

/**
 * Keeps a project's `skills-lock.json` (written by `bunx skills add`) in step with Skills that
 * Rigshelf updated, so `skills check` and `skills update` don't report them as modified.
 * The hash mirrors the skills CLI's `computeSkillFolderHash` (skills@1.9.1).
 */
const EXCLUDED_FILES = new Set(['metadata.json']);
const EXCLUDED_DIRECTORIES = new Set(['.git', '__pycache__', '__pypackages__']);
const MAX_LOCK_BYTES = 1024 * 1024;

async function collect(
  directory: string,
  prefix: string,
  root: string,
  ancestors: Set<string>,
  files: { path: string; content: Buffer }[],
): Promise<void> {
  const real = await realpath(directory);
  if (ancestors.has(real)) return;
  const branch = new Set(ancestors).add(real);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (EXCLUDED_FILES.has(entry.name)) continue;
    const full = join(directory, entry.name);
    let isDirectory = entry.isDirectory();
    if (isDirectory && EXCLUDED_DIRECTORIES.has(entry.name)) continue;
    if (entry.isSymbolicLink()) {
      const target = await realpath(full).catch(() => null);
      if (!target || (target !== root && !target.startsWith(root + sep))) continue;
      isDirectory = (await stat(target)).isDirectory();
      if (isDirectory && EXCLUDED_DIRECTORIES.has(entry.name)) continue;
    } else if (!isDirectory && !entry.isFile()) continue;
    if (isDirectory) await collect(full, `${prefix}${entry.name}/`, root, branch, files);
    else files.push({ path: `${prefix}${entry.name}`, content: await readFile(full) });
  }
}

export async function skillFolderHash(directory: string): Promise<string> {
  const files: { path: string; content: Buffer }[] = [];
  await collect(directory, '', await realpath(directory), new Set(), files);
  const entries = files
    .map((file) => ({
      path: Buffer.from(file.path, 'utf8'),
      content:
        file.content.includes(0) || !file.content.includes('\r\n')
          ? file.content
          : Buffer.from(file.content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1'),
    }))
    .sort((left, right) => Buffer.compare(left.path, right.path));
  const digest = createHash('sha256');
  for (const { path, content } of entries) {
    digest.update(path);
    digest.update('\0');
    digest.update(String(content.length));
    digest.update('\0');
    digest.update(content);
  }
  return digest.digest('hex');
}

interface LockFile {
  skills?: Record<string, { source?: string; commit?: string; computedHash?: string }>;
}

/**
 * Returns the lock file's new text after recording `name`'s current folder hash, and the upstream
 * commit when the lock already points at the same repository. Undefined when nothing changes.
 */
export async function updatedSkillsLock(
  lockText: string,
  name: string,
  folder: string,
  upstream?: { repository: string; commit?: string },
): Promise<string | undefined> {
  if (lockText.length > MAX_LOCK_BYTES) return undefined;
  const lock = JSON.parse(lockText) as LockFile;
  const entry = lock.skills?.[name];
  if (!entry) return undefined;
  const next = { ...entry, computedHash: await skillFolderHash(folder) };
  if (
    upstream?.commit &&
    typeof entry.source === 'string' &&
    entry.source.toLowerCase() === upstream.repository.toLowerCase()
  )
    next.commit = upstream.commit;
  if (next.computedHash === entry.computedHash && next.commit === entry.commit) return undefined;
  const indent = /^\{\n(\s+)"/.exec(lockText)?.[1] ?? '  ';
  return `${JSON.stringify({ ...lock, skills: { ...lock.skills, [name]: next } }, null, indent)}${lockText.endsWith('\n') ? '\n' : ''}`;
}
