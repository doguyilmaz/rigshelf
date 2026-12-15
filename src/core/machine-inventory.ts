import { createHash } from 'node:crypto';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { VERSION } from '../version';
import { ignoredDirectories, instructionNames, skillPaths } from './inventory-paths';
import { readLocalBytes } from './local-files';
import { mentionsPath, replacePaths } from './machine-paths';
import {
  accountFiles,
  CLAUDE_MANAGED_SKILLS,
  CLAUDE_SETTINGS,
  type GlobalRoot,
  globalGuidanceFiles,
  guidanceImports,
  junkFiles,
  SETTINGS_COMMAND_KEYS,
} from './machine-scope';
import { claudeMemoryKey } from './memory-locations';
import { hash, inside, redact } from './safety';
import type { Store } from './store';

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_ITEMS = 50_000;
const MAX_FILES_PER_FOLDER = 2_000;
const MAX_PROJECTS = 300;
const MAX_PROJECT_DEPTH = 4;
const MAX_NESTED_FOLDERS = 6000;
const MAX_FOLDERS_PER_REPO = 600;
const MAX_INVENTORY_TEXT = 32 * 1024 * 1024;

export const machineGroups = ['skill', 'guidance', 'mcp', 'settings', 'rules', 'memory'] as const;
export type MachineGroup = (typeof machineGroups)[number];
const privacyLevels = ['portable', 'machine-specific', 'private'] as const;
type Privacy = (typeof privacyLevels)[number];

const RelativeKey = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (value) =>
      !isAbsolute(value) &&
      !value.includes('\0') &&
      !value.includes('\\') &&
      value.split('/').every((part) => part && part !== '.' && part !== '..'),
    'Inventory keys must be relative paths inside their root.',
  );
const ItemSchema = z.object({
  key: RelativeKey,
  group: z.enum(machineGroups),
  harness: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  files: z.number().int().min(0).max(MAX_FILES_PER_FOLDER),
  bytes: z.number().int().min(0),
  privacy: z.enum(privacyLevels),
  linked: z.literal(true).optional(),
});
const InventorySchema = z.object({
  version: z.literal(1),
  rigshelf: z.string().max(50),
  global: z.array(ItemSchema).max(MAX_ITEMS),
  subfoldersLimited: z.literal(true).optional(),
  folderKeys: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .max(MAX_NESTED_FOLDERS)
    .optional(),
  projects: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        repository: z.string().max(300).nullable(),
        items: z.array(ItemSchema).max(MAX_ITEMS),
      }),
    )
    .max(MAX_PROJECTS),
});
export type MachineItem = z.infer<typeof ItemSchema>;
export type MachineInventory = z.infer<typeof InventorySchema>;
type MachineProject = MachineInventory['projects'][number];

export function parseMachineInventory(text: string): MachineInventory {
  if (text.length > MAX_INVENTORY_TEXT) throw new Error('The machine inventory is too large.');
  return InventorySchema.parse(JSON.parse(text));
}

const globalFiles: [string, MachineGroup, string][] = [
  ...globalGuidanceFiles.map(([root, file, agent]): [string, MachineGroup, string] => [
    `${root}/${file}`,
    'guidance',
    agent,
  ]),
  [CLAUDE_SETTINGS, 'settings', 'claude'],
  ['.claude.json', 'settings', 'claude'],
  ['.codex/config.toml', 'settings', 'codex'],
  ['.kiro/settings/mcp.json', 'mcp', 'kiro'],
  ['.config/opencode/opencode.json', 'settings', 'opencode'],
  ['.gemini/settings.json', 'settings', 'gemini'],
  ['.grok/config.toml', 'settings', 'grok'],
];
const MAX_IMPORTS = 50;
const MAX_IMPORT_DEPTH = 4;

export async function withinFolder(root: string, path: string): Promise<boolean> {
  const [base, target] = await Promise.all([realpath(root), realpath(path)]).catch(() => []);
  return Boolean(base && target && base !== target && inside(base, target));
}

/** Markdown imports stay inside the importing agent's folder. */
export async function importedGuidance(home: string): Promise<[GlobalRoot, string, string][]> {
  const found: [GlobalRoot, string, string][] = [];
  const seen = new Set<string>();
  const visit = async (root: GlobalRoot, file: string, agent: string, depth: number) => {
    const folder = join(home, root);
    if (!(await withinFolder(home, join(folder, file)))) return;
    const text = await readLocalBytes(join(folder, file), MAX_FILE_BYTES)
      .then((bytes) => bytes.toString('utf8'))
      .catch(() => '');
    for (const spec of guidanceImports(text)) {
      if (found.length >= MAX_IMPORTS) return;
      const target = spec.startsWith('~/')
        ? join(home, spec.slice(2))
        : isAbsolute(spec)
          ? spec
          : join(folder, dirname(file), spec);
      if (!inside(folder, target) || seen.has(target) || !(await withinFolder(home, target)))
        continue;
      seen.add(target);
      if (!(await lstat(target).catch(() => undefined))?.isFile()) continue;
      const path = relative(folder, target).split('\\').join('/');
      found.push([root, path, agent]);
      if (depth < MAX_IMPORT_DEPTH) await visit(root, path, agent, depth + 1);
    }
  };
  for (const [root, file, agent] of globalGuidanceFiles) await visit(root, file, agent, 1);
  return found;
}
const projectFiles: [string, MachineGroup, string][] = [
  ['.mcp.json', 'mcp', 'claude'],
  ['.claude/settings.json', 'settings', 'claude'],
  ['.claude/settings.local.json', 'settings', 'claude'],
  ['.codex/config.toml', 'mcp', 'codex'],
  ['.kiro/settings/mcp.json', 'mcp', 'kiro'],
  ['opencode.json', 'mcp', 'opencode'],
  ['opencode.jsonc', 'mcp', 'opencode'],
  ['.agents/mcp_config.json', 'mcp', 'antigravity'],
  ['.grok/config.toml', 'mcp', 'grok'],
];
const globalSkillRoots: [string, string][] = [
  ...skillPaths,
  ['.config/opencode/skills', 'opencode'],
];
const ruleFolders = ['rules', 'agents', 'commands', 'hooks'];
const privateName = /(^|\/)(?:\.claude\.json|settings\.local\.json|\.env(?:\.[^/]*)?)$/;
interface Hashed {
  linked?: true;
  digest: string;
  bytes: number;
  privacy: Privacy;
}

function privacyOf(key: string, bytes: Buffer, roots: string[], scanSecrets: boolean): Privacy {
  if (privateName.test(key)) return 'private';
  const text = bytes.toString('utf8');
  if (scanSecrets && redact(text) !== text) return 'private';
  return roots.some((root) => mentionsPath(text, root)) ? 'machine-specific' : 'portable';
}

/** Settings compare without hooks and the status line, which each machine keeps unless sent. */
function comparable(key: string, bytes: Buffer): Buffer {
  if (key !== CLAUDE_SETTINGS) return bytes;
  try {
    const settings = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
    for (const name of SETTINGS_COMMAND_KEYS) delete settings[name];
    return Buffer.from(JSON.stringify(settings));
  } catch {
    return bytes;
  }
}

async function hashFile(
  path: string,
  key: string,
  roots: string[],
  scanSecrets = true,
  globalFile = false,
): Promise<Hashed | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (globalFile && info?.isSymbolicLink())
    return { linked: true, privacy: 'private', digest: hash('linked'), bytes: 0 };
  if (!info?.isFile() || info.size > MAX_FILE_BYTES) return;
  if (globalFile && !(await withinFolder(roots[0]!, path)))
    return { linked: true, privacy: 'private', digest: hash('linked'), bytes: 0 };
  const read = await readLocalBytes(path, MAX_FILE_BYTES);
  const bytes = globalFile ? comparable(key, read) : read;
  const privacy = privacyOf(key, bytes, roots, scanSecrets);
  return {
    digest: createHash('sha256')
      .update(
        privacy === 'machine-specific' ? withoutMachinePaths(bytes.toString('utf8'), roots) : bytes,
      )
      .digest('hex'),
    bytes: bytes.length,
    privacy,
  };
}

/** `roots[0]` is the home folder; a scan root that is the home folder itself counts as home. */
function withoutMachinePaths(text: string, roots: string[]): string {
  const [home, ...others] = roots;
  return replacePaths(text, [
    ...others.filter((root) => root !== home).map((root): [string, string] => [root, '\0root\0']),
    ...(home ? [[home, '\0home\0'] as [string, string]] : []),
  ]);
}

/** Files under `folder`, relative to `base`, skipping dependency, cache and VCS folders and OS junk files. */
export async function folderFiles(
  folder: string,
  base = folder,
  limit = MAX_FILES_PER_FOLDER,
  out: string[] = [],
): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (out.length >= limit) break;
    const path = join(folder, entry.name);
    if (entry.isDirectory() && !ignoredDirectories.has(entry.name))
      await folderFiles(path, base, limit, out);
    else if (entry.isFile() && !junkFiles.has(entry.name))
      out.push(relative(base, path).split('\\').join('/'));
  }
  return out;
}

const rank = (privacy: Privacy) => privacyLevels.indexOf(privacy);

/** A Skill folder digest covers each file's relative path and bytes, so a moved or renamed file counts as a change. */
async function hashFolder(
  folder: string,
  key: string,
  roots: string[],
): Promise<Hashed | undefined> {
  const target = await realpath(folder).catch(() => undefined);
  if (!target || !(await lstat(target)).isDirectory()) return;
  const files = await folderFiles(target);
  if (!files.length) return;
  const digest = createHash('sha256');
  let bytes = 0;
  let privacy: Privacy = 'portable';
  for (const file of files) {
    const hashed = await hashFile(join(target, file), `${key}/${file}`, roots, false);
    if (!hashed) continue;
    digest.update(`${file}\0${hashed.digest}\n`);
    bytes += hashed.bytes;
    if (rank(hashed.privacy) > rank(privacy)) privacy = hashed.privacy;
  }
  return { digest: digest.digest('hex'), bytes, privacy };
}

async function skillItems(root: string, roots: [string, string][], identity: string[]) {
  const items: MachineItem[] = [];
  for (const [folder, harness] of roots)
    for (const entry of await readdir(join(root, folder), { withFileTypes: true }).catch(
      () => [],
    )) {
      if ((!entry.isDirectory() && !entry.isSymbolicLink()) || entry.name.startsWith('.')) continue;
      const key = `${folder}/${entry.name}`;
      if (key === CLAUDE_MANAGED_SKILLS && root === identity[0]) continue;
      const hashed = await hashFolder(join(root, key), key, identity);
      if (hashed)
        items.push({
          key,
          group: 'skill',
          harness,
          files: (await folderFiles(await realpath(join(root, key)))).length,
          ...hashed,
        });
    }
  return items;
}

async function fileItems(
  root: string,
  files: [string, MachineGroup, string][],
  identity: string[],
  privateKeys?: Set<string>,
) {
  const items: MachineItem[] = [];
  for (const [key, group, harness] of files) {
    const hashed = await hashFile(join(root, key), key, identity, true, Boolean(privateKeys));
    if (hashed)
      items.push({
        key,
        group,
        harness,
        files: 1,
        ...hashed,
        ...(privateKeys?.has(key) ? { privacy: 'private' as const } : {}),
      });
  }
  return items;
}

async function ruleItems(root: string, prefix: string, identity: string[]) {
  const items: MachineItem[] = [];
  for (const folder of ruleFolders)
    for (const file of await folderFiles(join(root, folder))) {
      const hashed = await hashFile(
        join(root, folder, file),
        `${prefix}${folder}/${file}`,
        identity,
      );
      if (hashed)
        items.push({
          key: `${prefix}${folder}/${file}`,
          group: 'rules',
          harness: 'claude',
          files: 1,
          ...hashed,
        });
    }
  return items;
}

async function gitConfigPath(project: string): Promise<string | undefined> {
  const marker = join(project, '.git');
  const info = await lstat(marker).catch(() => undefined);
  if (info?.isDirectory()) return join(marker, 'config');
  if (!info?.isFile()) return;
  const pointer = (await readLocalBytes(marker, 8192)).toString('utf8').trim();
  if (!pointer.startsWith('gitdir: ')) return;
  const gitdir = resolve(project, pointer.slice(8));
  return basename(dirname(gitdir)) === 'worktrees'
    ? join(dirname(dirname(gitdir)), 'config')
    : join(gitdir, 'config');
}

export async function repositoryKey(project: string): Promise<string | undefined> {
  const config = await gitConfigPath(project);
  if (!config) return;
  const text = await readLocalBytes(config, 64 * 1024)
    .then((bytes) => bytes.toString('utf8'))
    .catch(() => '');
  const url = text.match(/\[remote "origin"\][^[]*?^\s*url\s*=\s*(\S+)/m)?.[1];
  if (!url || /[#?]/.test(url)) return;
  const hostAndPath = /^[a-z][\w+.-]*:\/\//i.test(url)
    ? url.replace(/^[a-z][\w+.-]*:\/\/(?:[^@/]+@)?/i, '').replace(/^([^/:]+):\d+\//, '$1/')
    : url.replace(/^(?:[^@/]+@)?([^:/]+):/, '$1/');
  return hostAndPath
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .toLowerCase();
}

async function findProjects(root: string, depth = 0, out: string[] = []): Promise<string[]> {
  if (out.length >= MAX_PROJECTS) return out;
  if (await lstat(join(root, '.git')).catch(() => undefined)) {
    out.push(root);
    return out;
  }
  if (depth >= MAX_PROJECT_DEPTH) return out;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name)))
    if (entry.isDirectory() && !entry.name.startsWith('.') && !ignoredDirectories.has(entry.name))
      await findProjects(join(root, entry.name), depth + 1, out);
  return out;
}

export async function inventoryRoots(store: Store, roots?: string[]): Promise<string[]> {
  const candidates = roots?.length ? roots : store.settings().roots;
  const existing = [];
  for (const root of candidates) {
    const canonical = await realpath(root).catch(() => undefined);
    if (canonical && (await lstat(canonical).catch(() => undefined))?.isDirectory())
      existing.push(canonical);
  }
  if (roots?.length && existing.length !== roots.length)
    throw new Error('A requested project root is unavailable. Check each --root path.');
  if (
    !roots?.length &&
    candidates.length === 1 &&
    candidates[0] === join(homedir(), 'Developer') &&
    !existing.length
  )
    return [homedir()];
  if (existing.length !== candidates.length)
    throw new Error('A saved project root is unavailable. Check scan folders or specify --root.');
  return candidates.length ? [...new Set(existing)] : [homedir()];
}

interface ProjectLocation {
  gitRoot?: string;
  path: string;
  name: string;
  repository: string | null;
}

export const folderKey = (repository: string) => hash(`subproject:${repository}`);

/** Use local directory entries for all destinations, never a path supplied by the sender. */
export async function projectLocations(roots: string[], requested?: Set<string>) {
  const repositories: string[] = [];
  for (const root of roots) await findProjects(resolve(root), 0, repositories);
  const projects: ProjectLocation[] = await Promise.all(
    [...new Set(repositories)].map(async (path) => ({
      path,
      name: basename(path),
      repository: (await repositoryKey(path)) ?? null,
    })),
  );
  const folderKeys = new Set<string>();
  let remaining = MAX_NESTED_FOLDERS;
  let subfoldersLimited = false;
  const origins = projects.filter((project) => project.repository);
  for (const [index, root] of origins.entries()) {
    if (projects.length >= MAX_PROJECTS) {
      subfoldersLimited = true;
      break;
    }
    // Reserve discovery capacity for each later clone, redistributing unused slots.
    const limit = Math.min(MAX_FOLDERS_PER_REPO, Math.floor(remaining / (origins.length - index)));
    const pending = [{ path: root.path, suffix: '', depth: 0 }];
    for (let i = 0; i < pending.length && projects.length < MAX_PROJECTS; i++) {
      const current = pending[i]!;
      const entries = await readdir(current.path, { withFileTypes: true }).catch(() => undefined);
      if (!entries) continue;
      if (current.depth) {
        if (entries.some((entry) => entry.name.toLowerCase() === '.git')) continue;
        const repository = `${root.repository}#${current.suffix}`;
        const name = `${root.name}/${current.suffix}`;
        if (repository.length > 300 || name.length > 255) continue;
        const marker = entries.some((entry) => entry.name === '.rigshelf' && entry.isDirectory());
        const hasKit =
          marker &&
          (await lstat(join(current.path, '.rigshelf/kit.json')).catch(() => undefined))?.isFile();
        if (hasKit || requested?.has(repository))
          projects.push({ path: current.path, name, repository, gitRoot: root.path });
        else folderKeys.add(folderKey(repository));
      }
      if (current.depth >= MAX_PROJECT_DEPTH) continue;
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (
          !entry.isDirectory() ||
          entry.name.startsWith('.') ||
          ignoredDirectories.has(entry.name) ||
          /[\\#:]|\p{Cc}/u.test(entry.name)
        )
          continue;
        if (pending.length > limit) {
          subfoldersLimited = true;
          break;
        }
        pending.push({
          path: join(current.path, entry.name),
          suffix: current.suffix ? `${current.suffix}/${entry.name}` : entry.name,
          depth: current.depth + 1,
        });
        remaining--;
      }
    }
  }
  return {
    projects,
    folderKeys: [...folderKeys],
    subfoldersLimited: subfoldersLimited || projects.length >= MAX_PROJECTS,
  };
}

export async function machineProjects(
  roots: string[],
  requested?: Set<string>,
): Promise<ProjectLocation[]> {
  return (await projectLocations(roots, requested)).projects;
}

async function projectInventory(
  { path: project, name, repository }: ProjectLocation,
  home: string,
): Promise<MachineProject> {
  const identity = [home, project];
  const memory = join(home, '.claude/projects', claudeMemoryKey(project), 'memory');
  const memoryItems: MachineItem[] = [];
  for (const file of await folderFiles(memory)) {
    const hashed = await hashFile(join(memory, file), `memory/${file}`, identity);
    if (hashed)
      memoryItems.push({
        key: `memory/${file}`,
        group: 'memory',
        harness: 'claude',
        files: 1,
        ...hashed,
        privacy: hashed.privacy === 'private' ? 'private' : 'machine-specific',
      });
  }
  return {
    name,
    repository,
    items: [
      ...(await skillItems(project, skillPaths, identity)),
      ...(await fileItems(
        project,
        [...instructionNames].map((name) => [
          name,
          'guidance',
          name.startsWith('CLAUDE') ? 'claude' : 'shared',
        ]),
        identity,
      )),
      ...(await fileItems(project, projectFiles, identity)),
      ...(await ruleItems(join(project, '.claude'), '.claude/', identity)),
      ...memoryItems,
    ],
  };
}

export async function buildMachineInventory(options: {
  home: string;
  roots: string[];
}): Promise<MachineInventory> {
  const { home } = options;
  const { projects, folderKeys, subfoldersLimited } = await projectLocations(options.roots);
  const identity = [home, ...options.roots.map((root) => resolve(root))];
  return {
    version: 1,
    rigshelf: VERSION,
    ...(subfoldersLimited ? { subfoldersLimited: true } : {}),
    ...(folderKeys.length ? { folderKeys } : {}),
    global: [
      ...(await skillItems(home, globalSkillRoots, identity)),
      ...(await fileItems(
        home,
        [
          ...globalFiles,
          ...(
            await importedGuidance(home)
          ).map(([root, path, agent]): [string, MachineGroup, string] => [
            `${root}/${path}`,
            'guidance',
            agent,
          ]),
        ],
        identity,
        new Set(accountFiles.map(([key]) => key)),
      )),
      ...(await ruleItems(join(home, '.claude'), '.claude/', identity)),
    ],
    projects: await Promise.all(
      projects.slice(0, MAX_PROJECTS).map((project) => projectInventory(project, home)),
    ),
  };
}
