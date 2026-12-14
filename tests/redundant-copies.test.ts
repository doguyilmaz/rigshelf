import { afterEach, expect, test } from 'bun:test';
import { chmod, mkdir, rm, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createPlan, executePlan } from '../src/core/planner';
import { recoverPlan } from '../src/core/recovery';
import { hash } from '../src/core/safety';
import { fixture, sampleSkill } from './helpers';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function writeSkill(folder: string, script = 'echo hi\n') {
  await mkdir(join(folder, 'scripts'), { recursive: true });
  await Bun.write(join(folder, 'SKILL.md'), '---\nname: demo\ndescription: Demo.\n---\nBody\n');
  await Bun.write(join(folder, 'scripts', 'run.sh'), script);
  await chmod(join(folder, 'scripts', 'run.sh'), 0o755);
}

async function setup() {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const entry = sampleSkill(data.store);
  const local = join(data.project, '.claude', 'skills', 'demo');
  const global = join(data.home, '.claude', 'skills', 'demo');
  await writeSkill(local);
  await writeSkill(global);
  const lastSeen = new Date().toISOString();
  const projectId = `project-${hash(data.project).slice(0, 20)}`;
  data.store.installation({
    path: local,
    provider: 'claude',
    entryId: entry.id,
    projectId,
    scope: 'project',
    lastSeen,
  });
  data.store.installation({
    path: global,
    provider: 'claude',
    entryId: entry.id,
    projectId: null,
    scope: 'global',
    lastSeen,
  });
  const plan = (removeCopies: string[]) =>
    createPlan(data.store, {
      projectPath: data.project,
      providers: ['claude'],
      entryIds: [],
      includeRules: false,
      removeCopies,
    });
  return { ...data, local, global, plan };
}

test('an identical project copy is removed in the plan and restored with its modes on rollback', async () => {
  const { store, project, local, plan } = await setup();
  await mkdir(join(local, 'empty'), { mode: 0o750 });
  await chmod(join(local, 'empty'), 0o750);
  const prepared = await plan([local]);
  const removals = prepared.changes.filter((change) => change.after === null);
  expect(removals.map((change) => change.path).sort()).toEqual([
    '.claude/skills/demo/SKILL.md',
    '.claude/skills/demo/scripts/run.sh',
  ]);
  const folders = prepared.removedDirectories?.map((folder) => folder.path) ?? [];
  expect(folders.at(-1)).toBe('.claude/skills/demo');
  expect(folders.slice(0, -1).sort()).toEqual([
    '.claude/skills/demo/empty',
    '.claude/skills/demo/scripts',
  ]);
  await executePlan(store, prepared.id, 'apply');
  expect(await stat(local).catch(() => null)).toBeNull();
  expect(await stat(join(project, '.claude', 'skills')).catch(() => null)).not.toBeNull();
  await executePlan(store, prepared.id, 'rollback');
  expect(await Bun.file(join(local, 'scripts', 'run.sh')).text()).toBe('echo hi\n');
  expect((await stat(join(local, 'scripts', 'run.sh'))).mode & 0o777).toBe(0o755);
  expect((await stat(join(local, 'empty'))).mode & 0o777).toBe(0o750);
});

test('rollback keeps the mode of a folder that came back before it ran', async () => {
  const { store, local, plan } = await setup();
  const prepared = await plan([local]);
  await executePlan(store, prepared.id, 'apply');
  await mkdir(local, { mode: 0o700 });
  await chmod(local, 0o700);
  await executePlan(store, prepared.id, 'rollback');
  expect((await stat(local)).mode & 0o777).toBe(0o700);
  expect((await stat(join(local, 'scripts'))).isDirectory()).toBe(true);
  expect(await Bun.file(join(local, 'SKILL.md')).exists()).toBe(true);
});

test('recovering an interrupted removal brings the folders back with their modes', async () => {
  const { store, local, plan } = await setup();
  await mkdir(join(local, 'empty'), { mode: 0o750 });
  await chmod(join(local, 'empty'), 0o750);
  const prepared = await plan([local]);
  await executePlan(store, prepared.id, 'apply');
  const journal = store.get<Record<string, unknown>>('journal', prepared.id);
  store.put('journal', { ...journal, id: prepared.id, state: 'writing', direction: 'apply' });
  await recoverPlan(store, prepared.id);
  expect((await stat(join(local, 'empty'))).mode & 0o777).toBe(0o750);
  expect((await stat(join(local, 'scripts'))).mode & 0o777).toBe(0o755);
  expect((await stat(join(local, 'scripts', 'run.sh'))).mode & 0o777).toBe(0o755);
});

test('a copy whose script lost its executable bit is not the same as the global one', async () => {
  const { local, plan } = await setup();
  await chmod(join(local, 'scripts', 'run.sh'), 0o644);
  await expect(plan([local])).rejects.toThrow();
});

test('apply stops when a file to remove changed its permissions after planning', async () => {
  const { store, local, plan } = await setup();
  const prepared = await plan([local]);
  await chmod(join(local, 'scripts', 'run.sh'), 0o700);
  await expect(executePlan(store, prepared.id, 'apply')).rejects.toThrow('File changed');
  expect(await Bun.file(join(local, 'SKILL.md')).exists()).toBe(true);
});

test('recovering an interrupted rollback removes only the folders that rollback created', async () => {
  const { store, local, plan } = await setup();
  const prepared = await plan([local]);
  await executePlan(store, prepared.id, 'apply');
  await mkdir(local);
  await executePlan(store, prepared.id, 'rollback');
  const journal = store.get<Record<string, unknown>>('journal', prepared.id);
  expect(journal?.restoredDirectories).toEqual(['.claude/skills/demo/scripts']);
  store.put('journal', { ...journal, id: prepared.id, state: 'writing', direction: 'rollback' });
  await recoverPlan(store, prepared.id);
  expect((await stat(local)).isDirectory()).toBe(true);
  expect(await stat(join(local, 'scripts')).catch(() => null)).toBeNull();
  expect(await Bun.file(join(local, 'SKILL.md')).exists()).toBe(false);
});

test('a rollback that cannot restore every folder removes the ones it created', async () => {
  const { store, project, local, plan } = await setup();
  await mkdir(join(local, 'aa'));
  await mkdir(join(local, 'nested', 'deep'), { recursive: true });
  const prepared = await plan([local]);
  await executePlan(store, prepared.id, 'apply');
  await mkdir(local);
  await Bun.write(join(local, 'nested'), 'a file where a folder was');
  await expect(executePlan(store, prepared.id, 'rollback')).rejects.toThrow('in its place');
  expect(await stat(join(local, 'aa')).catch(() => null)).toBeNull();
  expect(await Bun.file(join(local, 'nested')).text()).toBe('a file where a folder was');
  expect(await stat(join(project, '.claude', 'skills', 'demo')).catch(() => null)).not.toBeNull();
});

test('rollback refuses when a file took the place of an empty folder', async () => {
  const { store, local, plan } = await setup();
  await mkdir(join(local, 'empty'));
  const prepared = await plan([local]);
  await executePlan(store, prepared.id, 'apply');
  await mkdir(local);
  await Bun.write(join(local, 'empty'), 'not a folder');
  await expect(executePlan(store, prepared.id, 'rollback')).rejects.toThrow('in its place');
  expect(store.get<{ status: string }>('plan', prepared.id)?.status).toBe('applied');
});

test('a global copy that is a link back to the project copy does not count', async () => {
  const { global, local, plan } = await setup();
  await rm(global, { recursive: true });
  await symlink(local, global);
  await expect(plan([local])).rejects.toThrow('removing the copy would break it');
});

test('apply stops when the global copy changed after planning', async () => {
  const { store, global, local, plan } = await setup();
  const prepared = await plan([local]);
  await Bun.write(join(global, 'SKILL.md'), 'changed\n');
  await expect(executePlan(store, prepared.id, 'apply')).rejects.toThrow('changed since planning');
  expect(await Bun.file(join(local, 'SKILL.md')).exists()).toBe(true);
});

test('folder cleanup never follows a linked parent out of the project', async () => {
  const { store, project, local, plan } = await setup();
  await mkdir(join(local, 'nested', 'leaf'), { recursive: true });
  const prepared = await plan([local]);
  const outside = join(project, '..', 'outside');
  await mkdir(join(outside, 'leaf'), { recursive: true });
  await rm(join(local, 'nested'), { recursive: true });
  await symlink(outside, join(local, 'nested'));
  await executePlan(store, prepared.id, 'apply').catch(() => undefined);
  expect(await stat(join(outside, 'leaf')).catch(() => null)).not.toBeNull();
});

test('a copy that no longer matches the global one is refused', async () => {
  const { global, local, plan } = await setup();
  await Bun.write(join(global, 'scripts', 'run.sh'), 'echo changed\n');
  await expect(plan([local])).rejects.toThrow('no longer matches its global copy');
});

test('a path that is not a recorded copy in this project is refused', async () => {
  const { global, plan } = await setup();
  await expect(plan([global])).rejects.toThrow('Not a Skill copy in this project');
});

test('a copy another agent folder links to is refused so the link does not break', async () => {
  const { store, project, local, plan } = await setup();
  const link = join(project, '.agents', 'skills', 'demo');
  await mkdir(join(project, '.agents', 'skills'), { recursive: true });
  await symlink(local, link);
  store.installation({
    path: link,
    provider: 'codex',
    entryId: store.installations()[0]!.entryId,
    projectId: `project-${hash(project).slice(0, 20)}`,
    scope: 'project',
    lastSeen: new Date().toISOString(),
  });
  await expect(plan([local])).rejects.toThrow('removing the copy would break it');
});

test('a file named __proto__ is compared like any other file', async () => {
  const { global, local, plan } = await setup();
  await Bun.write(join(local, '__proto__'), 'mine\n');
  await Bun.write(join(global, '__proto__'), 'theirs\n');
  await expect(plan([local])).rejects.toThrow('no longer matches its global copy');
});

test('a copy removal planned by an older version is refused at apply', async () => {
  const { store, local, plan } = await setup();
  const prepared = await plan([local]);
  store.put('plan', { ...prepared, keptGlobals: undefined });
  await expect(executePlan(store, prepared.id, 'apply')).rejects.toThrow('older Rigshelf');
  expect(await Bun.file(join(local, 'SKILL.md')).exists()).toBe(true);
});
