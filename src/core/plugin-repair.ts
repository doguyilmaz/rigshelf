import { lstatSync, realpathSync } from 'node:fs';
import { lstat, mkdtemp, readdir, rename, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { readLocalBytes } from './local-files';
import { assertWritePath } from './safety';

const required = ['plugin.json', '.mcp.json', 'skills/rigshelf/SKILL.md'];
const allowed = new Set([...required, 'mcp.json', 'hooks/hooks.json']);
const folders = new Set(['skills', 'skills/rigshelf', 'hooks', '.in_use']);
const MAX_PLUGIN_FILE = 512 * 1024;

function configRoot() {
  return resolve(process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME ?? homedir(), '.claude'));
}

/** Claude can list a plugin after files have disappeared from its cache. */
export function inspectPlugin(path: unknown): true | undefined | { incomplete: string } {
  if (typeof path !== 'string' || !path) return undefined;
  const version = basename(path);
  if (
    !/^(?:[a-f0-9]{12,40}|\d+\.\d+\.\d+)$/.test(version) ||
    path !== join(configRoot(), 'plugins/cache/rigshelf/rigshelf', version)
  )
    return undefined;
  try {
    if (realpathSync(path) !== path) return undefined;
    for (const file of required) {
      const target = join(path, file);
      if (realpathSync(target) !== target) return undefined;
      const stat = lstatSync(target);
      if (!stat.isFile() || stat.nlink !== 1 || !stat.size) return undefined;
    }
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
      ? { incomplete: path }
      : undefined;
  }
}

/** Only a strict subset of the marketplace copy is eligible for a cache rebuild. */
async function verifyContents(cache: string, source: string, directory = ''): Promise<void> {
  for (const entry of await readdir(join(cache, directory), { withFileTypes: true })) {
    const file = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory() && folders.has(file)) {
      await verifyContents(cache, source, file);
      continue;
    }
    if (!entry.isFile() || !allowed.has(file)) throw new Error('Unexpected plugin file.');
    const original = await readLocalBytes(await assertWritePath(source, file), MAX_PLUGIN_FILE);
    if (!original.equals(await readLocalBytes(await assertWritePath(cache, file), MAX_PLUGIN_FILE)))
      throw new Error('Local plugin changes detected.');
  }
}

/** A same-version update can be a no-op. Keep the old tree and let Claude repopulate its own cache. */
export async function rebuildPlugin(cache: string, update: () => Promise<void>): Promise<string> {
  const root = configRoot();
  const plugins = join(root, 'plugins');
  const source = join(plugins, 'marketplaces/rigshelf/plugin');
  if (typeof inspectPlugin(cache) !== 'object')
    throw new Error('Plugin state changed. Retry the update.');
  const initial = await lstat(cache);
  if (!initial.isDirectory() || realpathSync(cache) !== cache || realpathSync(source) !== source)
    throw new Error('Could not verify the Claude Code plugin folders.');
  try {
    for (const file of required) {
      const bytes = await readLocalBytes(await assertWritePath(source, file), MAX_PLUGIN_FILE);
      if (!bytes.length) throw new Error('Empty marketplace file.');
    }
    await verifyContents(cache, source);
  } catch {
    throw new Error(
      'Claude Code: plugin files differ from the marketplace or cannot be verified. Review them manually.',
    );
  }
  const backup = await mkdtemp(join(plugins, '.rigshelf-repair-'));
  const original = join(backup, 'original');
  const current = await lstat(cache);
  if (
    current.ino !== initial.ino ||
    current.dev !== initial.dev ||
    typeof inspectPlugin(cache) !== 'object' ||
    realpathSync(backup) !== backup
  )
    throw new Error('Plugin state changed. Retry the update.');
  await rename(cache, original);
  try {
    await verifyContents(original, source);
    await update();
    return original;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Plugin repair failed.';
    try {
      const existing = lstatSync(cache, { throwIfNoEntry: false });
      if (existing || realpathSync(backup) !== backup) throw new Error('Cache changed.');
      await assertWritePath(root, `plugins/cache/rigshelf/rigshelf/${basename(cache)}/plugin.json`);
      await rename(original, cache);
    } catch {
      throw new Error(`${reason} Original plugin saved at ${original}`);
    }
    await rmdir(backup).catch(() => {});
    throw new Error(`${reason} Restored the previous plugin folder.`);
  }
}
