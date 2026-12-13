import { afterEach, expect, test } from 'bun:test';
import { chmod, mkdir, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createPlan, executePlan } from '../src/core/planner';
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
  const prepared = await plan([local]);
  const removals = prepared.changes.filter((change) => change.after === null);
  expect(removals.map((change) => change.path).sort()).toEqual([
    '.claude/skills/demo/SKILL.md',
    '.claude/skills/demo/scripts/run.sh',
  ]);
  expect(prepared.removedDirectories).toEqual([
    '.claude/skills/demo/scripts',
    '.claude/skills/demo',
  ]);
  await executePlan(store, prepared.id, 'apply');
  expect(await stat(local).catch(() => null)).toBeNull();
  expect(await stat(join(project, '.claude', 'skills')).catch(() => null)).not.toBeNull();
  await executePlan(store, prepared.id, 'rollback');
  expect(await Bun.file(join(local, 'scripts', 'run.sh')).text()).toBe('echo hi\n');
  expect((await stat(join(local, 'scripts', 'run.sh'))).mode & 0o777).toBe(0o755);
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
