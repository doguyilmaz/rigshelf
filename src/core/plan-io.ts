import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rmdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { detectProject } from './detect';
import { guidanceTarget } from './guidance-paths';
import { importSkillDirectory } from './ingest';
import { parseKit, readKit } from './kit';
import { checkedMcpDefinition } from './mcp-definition';
import type { Change, Plan } from './model';
import { rootIdentity, syncOwnership } from './ownership';
import { planFile } from './plan-limits';
import { projectMcpFile } from './project-config';
import { preserveProjectInventory } from './project-inventory';
import { adapter } from './providers';
import { COPY_REMOVAL, verifyKeptGlobals } from './redundant-copies';
import { assertWritePath, checkedProject, hash, inside, now, safeRelative, slug } from './safety';
import type { Store } from './store';

async function verifyChanges(
  plan: Plan,
  direction: 'apply' | 'rollback',
  only?: Change,
): Promise<void> {
  await checkedProject(plan.projectPath);
  if (
    plan.rootIdentity !== undefined &&
    plan.rootIdentity !== (await rootIdentity(plan.projectPath))
  )
    throw new Error('Project root changed during the operation. Create a new plan.');
  for (const { source, target } of plan.guidanceLinks ?? []) {
    if (only && only.path !== target) continue;
    if ((await guidanceTarget(plan.projectPath, source)) !== target)
      throw new Error(`Guidance link changed: ${source}. Review the project before continuing.`);
  }
  for (const change of only ? [only] : plan.changes) {
    const path = await assertWritePath(plan.projectPath, change.path);
    const bytes = await planFile(path);
    const actual = bytes ? hash(bytes) : null;
    const expected =
      direction === 'apply'
        ? change.beforeHash
        : change.after === null
          ? null
          : hash(Buffer.from(change.after, 'base64'));
    const modeChanged =
      direction === 'apply' &&
      bytes &&
      change.beforeMode !== undefined &&
      ((await lstat(path)).mode & 0o777) !== change.beforeMode;
    if (actual !== expected || modeChanged)
      throw new Error(
        `File changed since ${direction === 'apply' ? 'planning' : 'setup'}: ${change.path}. Create a new plan or resolve it manually.`,
      );
  }
}

export async function writeChange(
  plan: Plan,
  change: Change,
  direction: 'apply' | 'rollback',
  guard?: () => Promise<void>,
): Promise<void> {
  const target = await assertWritePath(plan.projectPath, change.path);
  await verifyChanges(plan, direction, change);
  const content = direction === 'apply' ? change.after : change.before;
  if (content === null) {
    await guard?.();
    await verifyChanges(plan, direction, change);
    await unlink(target).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    return;
  }
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await assertWritePath(plan.projectPath, change.path);
  const temporary = `${target}.rigshelf-${randomUUID()}`;
  try {
    const mode = direction === 'apply' ? change.afterMode || 0o600 : change.beforeMode || 0o600;
    const handle = await open(temporary, 'wx', mode);
    try {
      await handle.chmod(mode);
      await handle.writeFile(Buffer.from(content, 'base64'));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await guard?.();
    await verifyChanges(plan, direction, change);
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function stillMissing(plan: Plan): Promise<string[]> {
  const missing: string[] = [];
  for (const path of plan.createdDirectories || [])
    if (!(await lstat(join(plan.projectPath, safeRelative(path))).catch(() => null)))
      missing.push(path);
  return missing;
}

/** The project folder at `path` when it is a real folder reached without links; never outside the project. */
async function ownDirectory(projectPath: string, path: string): Promise<string | undefined> {
  try {
    const target = join(projectPath, safeRelative(path));
    if (!(await lstat(target)).isDirectory()) return undefined;
    const [root, real] = await Promise.all([realpath(projectPath), realpath(target)]);
    return real === join(root, path) ? target : undefined;
  } catch {
    return undefined;
  }
}

export async function removeCreatedDirectories(plan: Plan): Promise<void> {
  for (const path of plan.createdDirectories || []) {
    const target = await ownDirectory(plan.projectPath, path);
    if (target) await rmdir(target).catch(() => undefined);
  }
}

export async function removeEmptiedDirectories(plan: Plan): Promise<void> {
  for (const folder of plan.removedDirectories || []) {
    if (typeof folder !== 'object') continue;
    const target = await ownDirectory(plan.projectPath, folder.path);
    if (target) await rmdir(target).catch(() => undefined);
  }
}

/** Removes the given folders, deepest first, when they are still empty folders inside the project. */
export async function removeDirectories(projectPath: string, paths: string[]): Promise<void> {
  for (const path of [...paths].reverse()) {
    const target = await ownDirectory(projectPath, path);
    if (target) await rmdir(target).catch(() => undefined);
  }
}

/**
 * Recreates missing folders of removed copies, parents first; folders that exist stay as they are.
 * Returns the folders it created.
 */
export async function restoreRemovedDirectories(
  plan: Plan,
  onCreated: (path: string) => void = () => undefined,
): Promise<string[]> {
  const created: string[] = [];
  for (const folder of [...(plan.removedDirectories || [])].reverse()) {
    if (typeof folder !== 'object') continue;
    const target = join(plan.projectPath, safeRelative(folder.path));
    const existing = await lstat(target).catch(() => null);
    if (existing && !(await ownDirectory(plan.projectPath, folder.path)))
      throw new Error(`Cannot restore ${folder.path}: a file or link is in its place.`);
    if (existing) continue;
    const parent = dirname(folder.path);
    if (parent !== '.' && !(await ownDirectory(plan.projectPath, parent)))
      throw new Error(`Cannot restore ${folder.path}: its parent folder is missing or linked.`);
    await mkdir(target, { mode: folder.mode });
    created.push(folder.path);
    onCreated(folder.path);
    if (process.platform === 'win32') continue;
    const handle = await open(
      target,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      await handle.chmod(folder.mode);
    } finally {
      await handle.close();
    }
  }
  return created;
}

interface Journal {
  id: string;
  direction: 'apply' | 'rollback';
  state: 'writing' | 'complete' | 'reverted' | 'needs-recovery' | 'recovered';
  changes: string[];
  startedAt: string;
  completedAt?: string;
  errors?: string[];
  /** Folders a rollback recreated, so an interrupted rollback removes only those. */
  restoredDirectories?: string[];
}

async function applyChanges(
  store: Store,
  plan: Plan,
  journal: Journal,
  guard?: () => Promise<void>,
): Promise<void> {
  const written: Change[] = [];
  try {
    for (const change of plan.changes) {
      await guard?.();
      await writeChange(plan, change, journal.direction, guard);
      written.push(change);
    }
    await guard?.();
  } catch (error) {
    const failures: string[] = [];
    for (const change of written.reverse()) {
      try {
        await writeChange(plan, change, journal.direction === 'apply' ? 'rollback' : 'apply');
      } catch {
        failures.push(change.path);
      }
    }
    if (!failures.length)
      if (journal.direction === 'apply') await removeCreatedDirectories(plan);
      else await removeDirectories(plan.projectPath, journal.restoredDirectories ?? []);
    store.put('journal', {
      ...journal,
      state: failures.length ? 'needs-recovery' : 'reverted',
      errors: failures,
    });
    store.event(
      'setup.failed',
      failures.length
        ? `Interrupted changes need recovery: ${plan.id}`
        : `Failed changes reverted: ${plan.id}`,
    );
    if (failures.length)
      throw new Error(
        `Operation failed; ${failures.length} files need recovery. Inspect plan ${plan.id}.`,
      );
    throw error;
  }
}

export async function executePlan(
  store: Store,
  id: string,
  direction: 'apply' | 'rollback',
  guard?: () => Promise<void>,
): Promise<Plan> {
  const plan = store.get<Plan>('plan', id);
  if (!plan) throw new Error('Plan not found');
  if (plan.status !== (direction === 'apply' ? 'planned' : 'applied'))
    throw new Error(`Cannot ${direction} a ${plan.status} plan.`);
  if (plan.purpose === 'setup' && (!plan.ownershipAfter || !plan.manifestHash))
    throw new Error('This legacy plan has no reviewed ownership record. Create a new plan.');
  if (direction === 'apply' && plan.purpose === 'setup')
    for (const entryId of plan.entries) {
      const entry = store.entry(entryId);
      if (entry?.kind === 'mcp') checkedMcpDefinition(entry.body);
    }
  await checkedProject(plan.projectPath);
  if (
    plan.rootIdentity !== undefined &&
    plan.rootIdentity !== (await rootIdentity(plan.projectPath))
  )
    throw new Error('Project root changed since planning. Create a new plan.');
  await mkdir(plan.projectPath, { recursive: true });
  plan.rootIdentity = await rootIdentity(plan.projectPath);
  const lockPath = join(plan.projectPath, '.rigshelf-write.lock');
  const lock = await open(lockPath, 'wx', 0o600).catch((error) => {
    throw new Error(
      error.code === 'EEXIST'
        ? 'A project write is already in progress. Use recover after inspecting an interrupted operation.'
        : `The project folder is not writable (${error.code}). Check its permissions and try again.`,
    );
  });
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, planId: plan.id, direction }));
    await guard?.();
    await verifyChanges(plan, direction);
    if (direction === 'apply') {
      if (plan.changes.some((change) => change.reason === COPY_REMOVAL) && !plan.keptGlobals)
        throw new Error('This plan was made by an older Rigshelf. Create a new plan.');
      await verifyKeptGlobals(plan.keptGlobals ?? [], plan.projectPath);
    }
    if (direction === 'apply') {
      plan.createdDirectories = await stillMissing(plan);
      const projectId = `project-${hash(plan.projectPath).slice(0, 20)}`;
      plan.installationsBefore = store
        .installations()
        .filter((location) => location.projectId === projectId);
    }
    store.put('plan', plan);
    const journal: Journal = {
      id: plan.id,
      direction,
      state: 'writing',
      changes: plan.changes.map((change) => change.path),
      startedAt: now(),
    };
    store.put('journal', journal);
    if (direction === 'rollback') {
      const restored: string[] = [];
      journal.restoredDirectories = restored;
      try {
        await restoreRemovedDirectories(plan, (path) => {
          restored.push(path);
          store.put('journal', journal);
        });
      } catch (error) {
        await removeDirectories(plan.projectPath, restored);
        store.put('journal', { ...journal, state: 'reverted', errors: [String(error)] });
        throw error;
      }
    }
    await applyChanges(store, plan, journal, guard);
    if (direction === 'rollback') await removeCreatedDirectories(plan);
    else await removeEmptiedDirectories(plan);
    await syncOwnership(store, plan, direction);
    await syncInstallations(store, plan, direction);
    plan.status = direction === 'apply' ? 'applied' : 'rolled-back';
    store.transaction(() => {
      store.put('plan', plan);
      store.put('journal', { ...journal, state: 'complete', completedAt: now() });
      store.event(
        `${plan.purpose === 'document' ? 'document' : 'setup'}.${direction === 'apply' ? 'applied' : 'rolled-back'}`,
        `${plan.changes.length} files · ${plan.projectPath.split('/').at(-1)}`,
      );
    });
    return plan;
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

const explicitUserSkillFolders = [
  '.agents/skills',
  '.claude/skills',
  '.codex/skills',
  '.cursor/skills',
  '.kiro/skills',
  '.grok/skills',
  '.opencode/skills',
  '.opencode/skill',
  '.config/opencode/skills',
  '.config/opencode/skill',
  '.gemini/skills',
  '.gemini/antigravity/skills',
];

async function allowedSkillBounds(projectPath: string, home: string): Promise<string[]> {
  const canonicalProject = await realpath(projectPath).catch(() => resolve(projectPath));
  const canonicalHome = await realpath(home).catch(() => resolve(home));
  const userBounds = (
    await Promise.all(
      explicitUserSkillFolders.map(async (folder) => {
        const canonical = await realpath(join(home, folder)).catch(() => undefined);
        return canonical === join(canonicalHome, folder) ? canonical : undefined;
      }),
    )
  ).filter((bound): bound is string => Boolean(bound));
  return [canonicalProject, ...userBounds];
}

export async function syncInstallations(
  store: Store,
  plan: Plan,
  direction?: 'apply' | 'rollback',
): Promise<void> {
  const effectiveDirection = direction ?? (plan.status === 'rolled-back' ? 'rollback' : 'apply');
  const project = await detectProject(plan.projectPath, plan.requirements || '');
  const manifestChange = plan.changes.find((change) => change.path === '.rigshelf/kit.json');
  const affectedIds = new Set(plan.entries);
  if (manifestChange?.before)
    for (const entry of parseKit(Buffer.from(manifestChange.before, 'base64').toString()).entries)
      affectedIds.add(entry.id);
  const changedPaths = plan.changes.map((change) => resolve(plan.projectPath, change.path));
  const touchedByPlan = (installationPath: string): boolean => {
    const file = resolve(installationPath.split('#')[0]!);
    return changedPaths.some((changed) => file === changed || inside(file, changed));
  };
  const kit = await readKit(plan.projectPath);
  const kitProviders = new Set<string>(kit?.providers || []);
  const previousLocations = store
    .installations()
    .filter(
      (location) =>
        location.projectId === project.id &&
        (touchedByPlan(location.path) ||
          (affectedIds.has(location.entryId) &&
            (effectiveDirection === 'rollback' || kitProviders.has(location.provider)))),
    );
  for (const location of previousLocations) store.removeInstallation(location.path);
  project.requirements = kit?.requirements || '';
  project.providers = kit?.providers || [];
  store.put('project', {
    ...preserveProjectInventory(store, project),
    ...store.get<object>('project-override', project.id),
  });
  if (effectiveDirection === 'rollback' && plan.installationsBefore) {
    const home = homedir();
    const bounds = await allowedSkillBounds(plan.projectPath, home);
    const canonicalProject = bounds[0]!;
    for (const location of plan.installationsBefore) {
      if (location.projectId !== project.id) continue;
      if (location.path.includes('#')) {
        const file = location.path.split('#')[0]!;
        const canonicalFile = await realpath(file).catch(() => undefined);
        if (
          canonicalFile &&
          inside(canonicalProject, canonicalFile) &&
          store.entry(location.entryId)
        )
          store.installation({ ...location, lastSeen: now() });
        continue;
      }
      const canonicalDir = await realpath(location.path).catch(() => undefined);
      const leaf = canonicalDir
        ? await lstat(join(canonicalDir, 'SKILL.md')).catch(() => undefined)
        : undefined;
      if (
        !canonicalDir ||
        !bounds.some((bound) => inside(bound, canonicalDir)) ||
        !leaf?.isFile() ||
        leaf.isSymbolicLink() ||
        leaf.nlink !== 1
      )
        continue;
      const entry =
        store.entry(location.entryId) ??
        (await importSkillDirectory(store, canonicalDir, home, bounds).catch(() => undefined));
      if (entry)
        store.installation({
          ...location,
          entryId: entry.id,
          lastSeen: now(),
        });
    }
    return;
  }
  if (!kit) {
    const home = homedir();
    const bounds = await allowedSkillBounds(plan.projectPath, home);
    for (const location of previousLocations) {
      if (location.path.includes('#')) continue;
      const canonicalDir = await realpath(location.path).catch(() => undefined);
      const leaf = canonicalDir
        ? await lstat(join(canonicalDir, 'SKILL.md')).catch(() => undefined)
        : undefined;
      if (
        !canonicalDir ||
        !bounds.some((bound) => inside(bound, canonicalDir)) ||
        !leaf?.isFile() ||
        leaf.isSymbolicLink() ||
        leaf.nlink !== 1
      )
        continue;
      const restored = await importSkillDirectory(store, canonicalDir, home, bounds).catch(
        () => undefined,
      );
      if (restored)
        store.installation({
          ...location,
          entryId: restored.id,
          lastSeen: now(),
        });
    }
    return;
  }
  for (const record of kit?.entries || [])
    for (const provider of kit?.providers || []) {
      const entry = store.entry(record.id);
      if (!entry) continue;
      const spec = adapter(provider);
      const path =
        entry.kind === 'skill'
          ? join(plan.projectPath, spec.skills!, slug(entry.name))
          : join(plan.projectPath, (await projectMcpFile(plan.projectPath, provider))!) +
            '#' +
            slug(entry.name);
      store.installation({
        entryId: entry.id,
        projectId: project.id,
        provider,
        path,
        scope: 'project',
        lastSeen: now(),
      });
    }
}
