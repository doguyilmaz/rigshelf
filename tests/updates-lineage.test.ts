import { afterEach, expect, test } from 'bun:test';
import { mkdir, readdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Layer, ManagedRuntime } from 'effect';
import { saveSkill, snapshotDigest } from '../src/core/ingest';
import type { Project, Source } from '../src/core/model';
import { Catalog } from '../src/services/Catalog';
import { Secrets } from '../src/services/Secrets';
import { Updates } from '../src/services/Updates';
import { lockEvidence, updateGroups } from '../src/services/update-status';
import { fixture, setUpdatedAt } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const skill = (text: string) =>
  `---\nname: shared-name\ndescription: A Skill two authors publish.\n---\n\n${text}\n`;
const files = (text: string, extra: Record<string, string> = {}) => [
  { path: 'SKILL.md', content: Buffer.from(skill(text)).toString('base64'), executable: false },
  ...Object.entries(extra).map(([path, content]) => ({
    path,
    content: Buffer.from(content).toString('base64'),
    executable: false,
  })),
];
const source = (id: string, repo: string): Source => ({
  id,
  name: repo,
  url: `https://github.com/${repo}`,
  type: 'github',
  recipe: '',
  status: 'reachable',
  notes: '',
});

async function setup() {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const alice = source('alice', 'alice/skills');
  const bob = source('bob', 'bob/skills');
  const local: Source = { ...alice, id: 'local', name: 'Local', url: '', type: 'local' };
  for (const value of [alice, bob, local]) data.store.put('source', value);
  const project: Project = {
    id: 'app',
    name: 'app',
    path: data.project,
    stacks: [],
    dependencies: [],
    providers: [],
    documents: [],
    detectedAt: '',
    requirements: '',
  };
  data.store.put('project', project);
  const setTime = (id: string, at: string) => setUpdatedAt(data.store, id, at);
  const aliceOld = saveSkill(
    data.store,
    skill('alice v1'),
    files('alice v1', { 'old.md': 'legacy' }),
    alice,
  );
  const aliceNew = saveSkill(data.store, skill('alice v2'), files('alice v2'), alice);
  const bobNewest = saveSkill(data.store, skill('bob v9'), files('bob v9'), bob);
  const edited = saveSkill(data.store, skill('mine'), files('mine'), local);
  setTime(aliceOld.id, '2026-01-01T00:00:00.000Z');
  setTime(aliceNew.id, '2026-02-01T00:00:00.000Z');
  setTime(bobNewest.id, '2026-03-01T00:00:00.000Z');
  const install = async (folder: string, entryId: string, contents: Record<string, string>) => {
    const path = join(data.project, '.agents/skills', folder);
    await mkdir(path, { recursive: true });
    for (const [name, text] of Object.entries(contents)) await writeFile(join(path, name), text);
    data.store.installation({
      entryId,
      projectId: 'app',
      provider: 'agents',
      path,
      scope: 'project',
      lastSeen: new Date().toISOString(),
    });
    return path;
  };
  const fromAlice = await install('shared-name', aliceOld.id, {
    'SKILL.md': skill('alice v1'),
    'old.md': 'legacy',
  });
  const mine = await install('shared-mine', edited.id, { 'SKILL.md': skill('mine') });
  const runtime = ManagedRuntime.make(
    Updates.layer.pipe(Layer.provide(Layer.merge(Catalog.layer(data.store), Secrets.memory()))),
  );
  cleanups.push(() => runtime.dispose());
  return { data, aliceNew, fromAlice, mine, runtime };
}

test('updates a copy within its own source even when another author published a newer one', async () => {
  const { data, aliceNew, fromAlice, mine } = await setup();
  const groups = updateGroups(
    data.store.entries(true),
    data.store.sources(),
    data.store.installations(),
  );
  const byPath = new Map(
    groups.flatMap((group) => group.installs.map((install) => [install.path, { group, install }])),
  );
  expect(byPath.get(fromAlice)?.install.state).toBe('update');
  expect(byPath.get(fromAlice)?.group.latestId).toBe(aliceNew.id);
  expect(byPath.get(mine)?.install.state).toBe('unknown');
});

test('skills-lock.json ties an edited copy to the repository it came from', async () => {
  const { data, mine } = await setup();
  const evidence = new Map([[mine, 'alice/skills']]);
  const groups = updateGroups(
    data.store.entries(true),
    data.store.sources(),
    data.store.installations(),
    evidence,
  );
  const install = groups.flatMap((group) => group.installs).find((item) => item.path === mine);
  expect(install?.state).toBe('edited');
  await writeFile(
    join(data.project, 'skills-lock.json'),
    JSON.stringify({ version: 2, skills: { 'shared-mine': { source: 'alice/skills' } } }),
  );
  const { runtime } = {
    runtime: ManagedRuntime.make(
      Updates.layer.pipe(Layer.provide(Layer.merge(Catalog.layer(data.store), Secrets.memory()))),
    ),
  };
  cleanups.push(() => runtime.dispose());
  const list = await runtime.runPromise(Updates.use((updates) => updates.list('app')));
  expect(
    list.groups
      .find((group) => group.key === 'skill:alice:shared-name')
      ?.installs.map((item) => item.state),
  ).toContain('edited');
});

test('identical releases from two sources follow the project lock and keep both histories', async () => {
  const { data, fromAlice, runtime } = await setup();
  const bob = data.store.get<Source>('source', 'bob')!;
  const shared = saveSkill(
    data.store,
    skill('alice v1'),
    files('alice v1', { 'old.md': 'legacy' }),
    bob,
    { upstreamRef: 'v1.0.0' },
  );
  expect(shared.sourceId).toBe('alice');
  const unpinned = updateGroups(
    data.store.entries(true),
    data.store.sources(),
    data.store.installations(),
  );
  expect(
    unpinned.find((row) => row.installs.some((install) => install.path === fromAlice))?.latestId,
  ).toBe('');
  await writeFile(
    join(data.project, 'skills-lock.json'),
    JSON.stringify({ skills: { 'shared-name': { source: 'bob/skills' } } }),
  );
  const before = await runtime.runPromise(Updates.use((updates) => updates.diff(fromAlice)));
  expect(before.installedId).toBe(shared.id);
  expect(before.state).toBe('update');
  const receipt = await runtime.runPromise(Updates.use((updates) => updates.apply([fromAlice])));
  expect(receipt.failed).toBeUndefined();
  expect(await readFile(join(fromAlice, 'SKILL.md'), 'utf8')).toBe(skill('bob v9'));
  await runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id)));
  expect(await readFile(join(fromAlice, 'SKILL.md'), 'utf8')).toBe(skill('alice v1'));
});

test('an update removes files upstream dropped, matches the new snapshot exactly, and undoes cleanly', async () => {
  const { data, aliceNew, fromAlice, runtime } = await setup();
  const receipt = await runtime.runPromise(Updates.use((updates) => updates.apply([fromAlice])));
  expect(await readdir(fromAlice)).toEqual(['SKILL.md']);
  const onDisk = await Promise.all(
    (await readdir(fromAlice)).map(async (path) => ({
      path,
      content: (await readFile(join(fromAlice, path))).toString('base64'),
      executable: false,
    })),
  );
  expect(snapshotDigest(onDisk)).toBe(aliceNew.digest);
  expect(JSON.stringify(receipt)).not.toContain(Buffer.from(skill('alice v1')).toString('base64'));
  await runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id)));
  expect((await readdir(fromAlice)).sort()).toEqual(['SKILL.md', 'old.md']);
  expect(await readFile(join(fromAlice, 'SKILL.md'), 'utf8')).toBe(skill('alice v1'));
  expect(data.store.installations().find((item) => item.path === fromAlice)?.entryId).not.toBe(
    aliceNew.id,
  );
});

test('a batch keeps the copies it updated when one in the middle fails', async () => {
  const { data, fromAlice, mine, runtime } = await setup();
  const second = join(data.project, '.claude/skills/shared-name');
  await mkdir(second, { recursive: true });
  await writeFile(join(second, 'SKILL.md'), skill('alice v1'));
  await writeFile(join(second, 'old.md'), 'legacy');
  data.store.installation({
    entryId: data.store.installations().find((item) => item.path === fromAlice)!.entryId,
    projectId: 'app',
    provider: 'claude',
    path: second,
    scope: 'project',
    lastSeen: new Date().toISOString(),
  });
  const receipt = await runtime.runPromise(
    Updates.use((updates) => updates.apply([fromAlice, mine, second])),
  );
  expect(receipt.items.map((item) => item.path)).toEqual([fromAlice, second]);
  expect(receipt.failed?.map((item) => item.path)).toEqual([mine]);
  expect(data.store.get('update-receipt', receipt.id)).toBeTruthy();
  await runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id)));
  expect(await readFile(join(second, 'SKILL.md'), 'utf8')).toBe(skill('alice v1'));
});

test('after an update a fresh scan sees the copy as current', async () => {
  const { scan } = await import('../src/core/scanner');
  const data = await fixture();
  cleanups.push(data.cleanup);
  const alice = source('alice', 'alice/skills');
  data.store.put('source', alice);
  const older = saveSkill(
    data.store,
    skill('alice v1'),
    files('alice v1', { 'old.md': 'legacy' }),
    alice,
  );
  const newer = saveSkill(data.store, skill('alice v2'), files('alice v2'), alice);
  setUpdatedAt(data.store, older.id, '2026-01-01T00:00:00.000Z');
  await mkdir(join(data.project, '.git'));
  await writeFile(join(data.project, 'package.json'), JSON.stringify({ name: 'app' }));
  const folder = join(data.project, '.claude/skills/shared-name');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'SKILL.md'), skill('alice v1'));
  await writeFile(join(folder, 'old.md'), 'legacy');
  await scan(data.store, { roots: [data.project], globals: false, home: data.home });
  const runtime = ManagedRuntime.make(
    Updates.layer.pipe(Layer.provide(Layer.merge(Catalog.layer(data.store), Secrets.memory()))),
  );
  cleanups.push(() => runtime.dispose());
  const stateOf = async () =>
    (await runtime.runPromise(Updates.use((updates) => updates.list()))).groups
      .flatMap((group) => group.installs)
      .find((install) => install.path === folder)?.state;
  expect(await stateOf()).toBe('update');
  await runtime.runPromise(Updates.use((updates) => updates.apply([folder])));
  await scan(data.store, { roots: [data.project], globals: false, home: data.home });
  expect(data.store.installations().find((item) => item.path === folder)?.entryId).toBe(newer.id);
  const all = updateGroups(
    data.store.entries(true),
    data.store.sources(),
    data.store.installations(),
  );
  expect(
    all.flatMap((group) => group.installs).find((install) => install.path === folder)?.state,
  ).toBe('current');
});

test('only a bounded regular project lock supplies upstream evidence', async () => {
  const { data, fromAlice } = await setup();
  const project: Project = {
    id: 'app',
    path: data.project,
    name: 'App',
    stacks: [],
    dependencies: [],
    providers: [],
    documents: [],
    detectedAt: '',
    requirements: '',
  };
  const lockPath = join(data.project, 'skills-lock.json');
  const raw = JSON.stringify({ skills: { 'shared-name': { source: 'Alice/Skills' } } });
  const evidence = () => lockEvidence([project], data.store.installations()).get(fromAlice);
  await writeFile(lockPath, raw);
  expect(evidence()).toBe('alice/skills');
  await writeFile(lockPath, raw + ' '.repeat(1024 * 1024));
  expect(evidence()).toBeUndefined();
  const otherPath = join(data.root, 'other-lock');
  await writeFile(otherPath, raw);
  await unlink(lockPath);
  await symlink(otherPath, lockPath);
  expect(evidence()).toBeUndefined();
});
