import { afterEach, expect, spyOn, test } from 'bun:test';
import { mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Layer, ManagedRuntime } from 'effect';
import { importSkillDirectory, saveSkill } from '../src/core/ingest';
import type { Project, Source } from '../src/core/model';
import { skillFolderName } from '../src/core/upstream';
import { Catalog } from '../src/services/Catalog';
import { Secrets } from '../src/services/Secrets';
import { skillFolderHash, updatedSkillsLock } from '../src/services/skills-lock';
import { Updates } from '../src/services/Updates';
import { updateGroups } from '../src/services/update-status';
import { fixture, setUpdatedAt } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const skill = (version: string) =>
  `---\nname: demo-skill\ndescription: Demo skill for update tests.\n---\n\nVersion ${version} instructions.\n`;
const packed = (version: string) => [
  { path: 'SKILL.md', content: Buffer.from(skill(version)).toString('base64'), executable: false },
];

async function setup() {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const upstream: Source = {
    id: 'demo-upstream',
    name: 'example/demo',
    url: 'https://github.com/example/demo',
    type: 'github',
    recipe: '',
    status: 'reachable',
    notes: '',
  };
  const local: Source = {
    ...upstream,
    id: 'demo-local',
    name: 'Local copies',
    url: '',
    type: 'local',
  };
  data.store.put('source', upstream);
  data.store.put('source', local);
  data.store.put('project', {
    id: 'app',
    name: 'App',
    path: data.project,
    stacks: [],
    dependencies: [],
    providers: [],
    documents: [],
    detectedAt: '',
    requirements: '',
  } satisfies Project);
  await writeFile(
    join(data.project, 'skills-lock.json'),
    JSON.stringify({ skills: { 'demo-b': { source: 'example/demo' } } }),
  );
  const older = saveSkill(data.store, skill('1'), packed('1'), upstream, {
    upstreamPath: 'skills/demo',
  });
  const newer = saveSkill(data.store, skill('2'), packed('2'), upstream, {
    upstreamPath: 'skills/demo',
  });
  setUpdatedAt(data.store, older.id, '2026-01-01T00:00:00.000Z');
  setUpdatedAt(data.store, newer.id, '2026-02-01T00:00:00.000Z');
  const edited = saveSkill(data.store, skill('1-local-edit'), packed('1-local-edit'), local);
  const install = async (name: string, entryId: string, version: string) => {
    const path = join(data.project, '.claude', 'skills', name);
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'SKILL.md'), skill(version));
    data.store.installation({
      entryId,
      projectId: 'app',
      provider: 'claude',
      path,
      scope: 'project',
      lastSeen: new Date().toISOString(),
    });
    return path;
  };
  const outdatedPath = await install('demo-a', older.id, '1');
  const editedPath = await install('demo-b', edited.id, '1-local-edit');
  const runtime = ManagedRuntime.make(
    Updates.layer.pipe(Layer.provide(Layer.merge(Catalog.layer(data.store), Secrets.memory()))),
  );
  cleanups.push(() => runtime.dispose());
  return { data, older, newer, outdatedPath, editedPath, runtime };
}

test('labels installed copies as outdated or locally edited against the newest upstream revision', async () => {
  const { data, newer, outdatedPath, editedPath } = await setup();
  const [group] = updateGroups(
    data.store.entries(true),
    data.store.sources(),
    data.store.installations(),
    new Map([[editedPath, 'example/demo']]),
  );
  expect(group.latestId).toBe(newer.id);
  const states = Object.fromEntries(group.installs.map((install) => [install.path, install.state]));
  expect(states[outdatedPath]).toBe('update');
  expect(states[editedPath]).toBe('edited');
});

test('updates an outdated copy in place and undoes it from the receipt', async () => {
  const { runtime, outdatedPath, newer, older, data } = await setup();
  const receipt = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  expect(receipt.items).toHaveLength(1);
  expect(await readFile(join(outdatedPath, 'SKILL.md'), 'utf8')).toBe(skill('2'));
  expect(data.store.installations().find((item) => item.path === outdatedPath)?.entryId).toBe(
    newer.id,
  );
  await runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id)));
  expect(await readFile(join(outdatedPath, 'SKILL.md'), 'utf8')).toBe(skill('1'));
  expect(data.store.installations().find((item) => item.path === outdatedPath)?.entryId).toBe(
    older.id,
  );
});

test('linked client paths update and undo one folder while an independent identical copy stays put', async () => {
  const { data, older, newer, outdatedPath, runtime } = await setup();
  const original = data.store.installations().find((item) => item.path === outdatedPath)!;
  const link = join(data.project, 'linked-client');
  const independent = join(data.project, 'independent-client');
  await symlink(outdatedPath, link, 'dir');
  await mkdir(independent);
  await writeFile(join(independent, 'SKILL.md'), older.body);
  data.store.installation({ ...original, path: link, provider: 'cline' });
  data.store.installation({ ...original, path: independent, provider: 'codex' });
  const listed = await runtime.runPromise(Updates.use((updates) => updates.list()));
  const locations = listed.groups[0]!.installs.filter((item) => item.state === 'update');
  expect(locations).toHaveLength(3);
  expect(new Set(locations.map((item) => item.folder)).size).toBe(2);
  const receipt = await runtime.runPromise(
    Updates.use((updates) => updates.apply([link, outdatedPath])),
  );
  expect(receipt.failed).toBeUndefined();
  expect(receipt.items.filter((item) => item.changes.length)).toHaveLength(1);
  const installed = () =>
    new Map(data.store.installations().map((item) => [item.path, item.entryId]));
  expect([
    installed().get(link),
    installed().get(outdatedPath),
    installed().get(independent),
  ]).toEqual([newer.id, newer.id, older.id]);
  await runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id)));
  expect([installed().get(link), installed().get(outdatedPath)]).toEqual([older.id, older.id]);
  expect(await readFile(join(link, 'SKILL.md'), 'utf8')).toBe(older.body);
});

test('a name match alone offers a comparison and requires the exact reviewed versions to replace', async () => {
  const { data, newer, editedPath, runtime } = await setup();
  await rm(join(data.project, 'skills-lock.json'));
  const list = await runtime.runPromise(Updates.use((updates) => updates.list()));
  expect(list.groups[0]?.installs.find((item) => item.path === editedPath)?.state).toBe('unknown');
  const diff = await runtime.runPromise(Updates.use((updates) => updates.diff(editedPath)));
  const replace = (reviewed?: typeof diff) =>
    runtime.runPromise(
      Updates.use((updates) => updates.apply([editedPath], { force: true, reviewed })),
    );
  expect((await replace()).items).toHaveLength(0);
  expect((await replace({ ...diff, latestId: 'no-longer-current' })).items).toHaveLength(0);
  expect((await replace({ ...diff, sourceKey: 'another-source' })).items).toHaveLength(0);
  await rename(editedPath, `${editedPath}-original`);
  await mkdir(editedPath);
  await writeFile(join(editedPath, 'SKILL.md'), skill('1-local-edit'));
  expect((await replace(diff)).items).toHaveLength(0);
  expect(await readFile(join(editedPath, 'SKILL.md'), 'utf8')).toBe(skill('1-local-edit'));
  const current = await runtime.runPromise(Updates.use((updates) => updates.diff(editedPath)));
  expect((await replace(current)).failed).toBeUndefined();
  expect(await readFile(join(editedPath, 'SKILL.md'), 'utf8')).toBe(newer.body);
});

test('a lock identifies the source of a scanned Skill without publishing its local bytes as an update', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const folder = join(data.home, '.agents/skills/demo-skill');
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(data.home, '.agents/skills-lock.json'),
    JSON.stringify({ skills: { 'demo-skill': { source: 'example/demo' } } }),
  );
  await writeFile(join(folder, 'SKILL.md'), skill('private-local'));
  const local = await importSkillDirectory(data.store, folder, data.home);
  const upstream = data.store.get<Source>('source', local.sourceId)!;
  expect(upstream.type).toBe('github');
  expect(local.observedOnly).toBe(true);
  const saved = saveSkill(data.store, skill('released'), packed('released'), upstream, {
    upstreamRef: 'release',
  });
  setUpdatedAt(data.store, saved.id, '2026-01-01T00:00:00.000Z');
  const install = {
    projectId: null,
    scope: 'global' as const,
    provider: 'agents',
    path: folder,
    lastSeen: '',
    entryId: local.id,
  };
  const [group] = updateGroups(data.store.entries(true), data.store.sources(), [install]);
  expect(group.latestId).toBe(saved.id);
  expect(group.installs[0]?.state).toBe('edited');
  const fetched = saveSkill(data.store, local.body, packed('private-local'), upstream, {
    upstreamRef: 'next',
  });
  expect(fetched.id).toBe(local.id);
  expect(fetched.observedOnly).toBeUndefined();
  const rescanned = await importSkillDirectory(data.store, folder, data.home);
  expect(rescanned.observedOnly).toBeUndefined();
  expect(rescanned.upstreamRef).toBe('next');
});

test('a client link into a native Plugin cache is excluded from Skill updates', async () => {
  const { runtime, data, outdatedPath, older } = await setup();
  const cached = join(data.project, '.claude/plugins/cache/example/plugin/1.0.0/skills/demo-a');
  await mkdir(cached, { recursive: true });
  await writeFile(join(cached, 'SKILL.md'), older.body);
  await rm(outdatedPath, { recursive: true });
  await symlink(cached, outdatedPath, 'dir');
  const list = await runtime.runPromise(Updates.use((updates) => updates.list()));
  expect(
    list.groups.flatMap((group) => group.installs).some((copy) => copy.path === outdatedPath),
  ).toBe(false);
  const receipt = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  expect(receipt.items).toHaveLength(0);
  expect(await readFile(join(cached, 'SKILL.md'), 'utf8')).toBe(older.body);
});

test('refuses to overwrite a locally edited copy unless confirmed, and shows the diff first', async () => {
  const { runtime, editedPath } = await setup();
  const refused = await runtime.runPromise(Updates.use((updates) => updates.apply([editedPath])));
  expect(refused.items).toHaveLength(0);
  expect(refused.failed?.[0]?.error).toContain('edited locally');
  const diff = await runtime.runPromise(Updates.use((updates) => updates.diff(editedPath)));
  expect(diff.state).toBe('edited');
  expect(diff.hunks.flatMap((hunk) => hunk.lines).some((line) => line._tag === 'Insert')).toBe(
    true,
  );
  await runtime.runPromise(Updates.use((updates) => updates.apply([editedPath], { force: true })));
  expect(await readFile(join(editedPath, 'SKILL.md'), 'utf8')).toBe(skill('2'));
});

test('applying a stale scan and undoing over a later edit preserve the working files', async () => {
  const { runtime, outdatedPath, data, older } = await setup();
  const path = join(outdatedPath, 'SKILL.md');
  await writeFile(path, 'new local draft');
  const failed = await runtime.runPromise(
    Updates.use((updates) => updates.apply([outdatedPath], { force: true })),
  );
  expect(failed.failed?.[0]?.error).toContain('changed since the scan');
  expect(failed.items).toHaveLength(0);
  expect(await readFile(path, 'utf8')).toBe('new local draft');
  expect(data.store.installations().find((install) => install.path === outdatedPath)?.entryId).toBe(
    older.id,
  );
  await writeFile(path, skill('1'));
  const receipt = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  await writeFile(path, 'later local draft');
  await expect(
    runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id))),
  ).rejects.toThrow('since been edited');
  expect(await readFile(path, 'utf8')).toBe('later local draft');
});

test('saves the update policy and counts installed copies per state', async () => {
  const { runtime } = await setup();
  const policy = await runtime.runPromise(
    Updates.use((updates) => updates.setPolicy({ mode: 'auto', checkEveryHours: 0 })),
  );
  expect(policy.mode).toBe('auto');
  const list = await runtime.runPromise(Updates.use((updates) => updates.list()));
  expect(list.counts).toEqual({ update: 1, edited: 1, current: 0 });
});

test('keeps a skills CLI lock entry in step with the update and restores it on undo', async () => {
  const { runtime, outdatedPath, data } = await setup();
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
  const installation = data.store.installations().find((item) => item.path === outdatedPath)!;
  data.store.installation({ ...installation, projectId: 'app' });
  const lockPath = join(data.project, 'skills-lock.json');
  const lock = `${JSON.stringify(
    {
      version: 2,
      skills: {
        'demo-a': {
          source: 'Example/Demo',
          commit: 'old',
          sourceType: 'github',
          skillPath: 'skills/demo/SKILL.md',
          computedHash: await skillFolderHash(outdatedPath),
        },
      },
    },
    null,
    2,
  )}\n`;
  await writeFile(lockPath, lock);
  const receipt = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  const updated = JSON.parse(await readFile(lockPath, 'utf8'));
  expect(updated.skills['demo-a'].computedHash).toBe(await skillFolderHash(outdatedPath));
  expect(updated.skills['demo-a'].computedHash).not.toBe(
    JSON.parse(lock).skills['demo-a'].computedHash,
  );
  expect(updated.skills['demo-a'].skillPath).toBe('skills/demo/SKILL.md');
  const updatedText = await readFile(lockPath, 'utf8');
  await writeFile(lockPath, `${updatedText} `);
  await expect(
    runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id))),
  ).rejects.toThrow('project lock changed');
  expect(await readFile(join(outdatedPath, 'SKILL.md'), 'utf8')).toBe(skill('2'));
  await writeFile(lockPath, updatedText);
  // Receipts from earlier releases predate lock hashes.
  const legacy = structuredClone(receipt);
  const legacyLock = legacy.items[0]?.lockBefore;
  if (legacyLock) Reflect.deleteProperty(legacyLock, 'afterHash');
  data.store.put('update-receipt', legacy);
  await runtime.runPromise(Updates.use((updates) => updates.undo(receipt.id)));
  expect(await readFile(lockPath, 'utf8')).toBe(lock);
});

test('the lock hash matches the skills CLI algorithm', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const folder = join(data.project, 'skill');
  await mkdir(join(folder, 'nested'), { recursive: true });
  await writeFile(join(folder, 'SKILL.md'), 'a\r\nb\n');
  await writeFile(join(folder, 'nested', 'x.md'), 'x');
  await writeFile(join(folder, 'metadata.json'), '{}');
  expect(await skillFolderHash(folder)).toBe(
    new Bun.CryptoHasher('sha256')
      .update('SKILL.md\u00004\u0000a\nb\nnested/x.md\u00001\u0000x')
      .digest('hex'),
  );
  expect(await updatedSkillsLock(JSON.stringify({ skills: {} }), 'skill', folder)).toBeUndefined();
});

test('an update check keeps the keychain GitHub token out of the process environment', async () => {
  const { data } = await setup();
  const before = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  const runtime = ManagedRuntime.make(
    Updates.layer.pipe(
      Layer.provide(
        Layer.merge(Catalog.layer(data.store), Secrets.memory({ github: 'from-keychain' })),
      ),
    ),
  );
  cleanups.push(() => runtime.dispose());
  await runtime.runPromise(Updates.use((updates) => updates.check(['no-such-source'])));
  expect(process.env.GITHUB_TOKEN).toBeUndefined();
  if (before !== undefined) process.env.GITHUB_TOKEN = before;
});

test('a failed Skill is reported by its folder name', () => {
  expect(skillFolderName('skills/expo-router/SKILL.md')).toBe('expo-router');
  expect(skillFolderName('SKILL.md')).toBeUndefined();
});

test('the auto policy reports its receipt and the copies it could not update', async () => {
  const { runtime, outdatedPath } = await setup();
  await runtime.runPromise(
    Updates.use((updates) => updates.setPolicy({ mode: 'auto', checkEveryHours: 0 })),
  );
  await writeFile(join(outdatedPath, 'SKILL.md'), 'new local draft');
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(async () => new Response('', { status: 404 }), { preconnect: fetch.preconnect }),
  );
  const blocked = await runtime
    .runPromise(Updates.use((updates) => updates.check([])))
    .finally(() => fetchSpy.mockRestore());
  expect(blocked.applyFailed?.[0]?.path).toBe(outdatedPath);
  expect(blocked.appliedReceipt).toBeUndefined();
});

test('the auto policy leaves a copy alone when the newer snapshot only drops files the skills CLI skips', async () => {
  const { data, runtime, outdatedPath } = await setup();
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(async () => new Response('', { status: 404 }), { preconnect: fetch.preconnect }),
  );
  const upstream = data.store.sources().find((source) => source.id === 'demo-upstream')!;
  const metadata = {
    path: 'metadata.json',
    content: Buffer.from('{}').toString('base64'),
    executable: false,
  };
  const withMetadata = saveSkill(data.store, skill('3'), [...packed('3'), metadata], upstream, {
    upstreamPath: 'skills/demo',
  });
  const lean = saveSkill(data.store, skill('3'), packed('3'), upstream, {
    upstreamPath: 'skills/demo',
  });
  setUpdatedAt(data.store, withMetadata.id, '2026-03-01T00:00:00.000Z');
  setUpdatedAt(data.store, lean.id, '2026-04-01T00:00:00.000Z');
  const kept = join(data.project, '.claude', 'skills', 'demo-c');
  await mkdir(kept, { recursive: true });
  await writeFile(join(kept, 'SKILL.md'), skill('3'));
  await writeFile(join(kept, 'metadata.json'), '{}');
  data.store.installation({
    entryId: withMetadata.id,
    projectId: 'app',
    provider: 'claude',
    path: kept,
    scope: 'project',
    lastSeen: new Date().toISOString(),
  });
  await runtime.runPromise(
    Updates.use((updates) => updates.setPolicy({ mode: 'auto', checkEveryHours: 0 })),
  );
  const result = await runtime.runPromise(Updates.use((updates) => updates.check([])));
  fetchSpy.mockRestore();
  expect(result.appliedReceipt).toBeDefined();
  expect(await readFile(join(outdatedPath, 'SKILL.md'), 'utf8')).toBe(skill('3'));
  expect(await readFile(join(kept, 'metadata.json'), 'utf8')).toBe('{}');
});

test('rulesync-generated Skill folders are left to rulesync, also by the auto policy', async () => {
  const { data, runtime, outdatedPath } = await setup();
  await mkdir(join(data.project, '.rulesync', 'skills', 'demo-a'), { recursive: true });
  await writeFile(join(data.project, '.rulesync', 'skills', 'demo-a', 'SKILL.md'), skill('1'));
  await runtime.runPromise(
    Updates.use((updates) => updates.setPolicy({ mode: 'auto', checkEveryHours: 0 })),
  );
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(async () => new Response('', { status: 404 }), { preconnect: fetch.preconnect }),
  );
  const result = await runtime
    .runPromise(Updates.use((updates) => updates.check([])))
    .finally(() => fetchSpy.mockRestore());
  expect(result.applyFailed ?? []).toEqual([]);
  expect(result.appliedReceipt).toBeUndefined();
  expect(await readFile(join(outdatedPath, 'SKILL.md'), 'utf8')).toBe(skill('1'));
  const manual = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  expect(manual.failed?.[0]?.error).toContain('rulesync');
});

test('a same-name rulesync source with other instructions does not claim an installed Skill', async () => {
  const { data, runtime, outdatedPath } = await setup();
  await mkdir(join(data.project, '.rulesync', 'skills', 'demo-a'), { recursive: true });
  await writeFile(join(data.project, '.rulesync', 'skills', 'demo-a', 'SKILL.md'), skill('other'));
  const applied = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  expect(applied.failed ?? []).toEqual([]);
  expect(await readFile(join(outdatedPath, 'SKILL.md'), 'utf8')).toBe(skill('2'));
});

test('a link into a rulesync source folder is never written through', async () => {
  const { data, runtime, outdatedPath } = await setup();
  const source = join(data.project, '.rulesync', 'skills', 'demo-a');
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'SKILL.md'), skill('1'));
  await rm(outdatedPath, { recursive: true });
  await symlink(source, outdatedPath);
  const applied = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  expect(applied.failed?.[0]?.error).toContain('rulesync');
  expect(await readFile(join(source, 'SKILL.md'), 'utf8')).toBe(skill('1'));
});

test('rulesync matching ignores BOM and line endings, and anything inside .rulesync stays protected', async () => {
  const { data, runtime, outdatedPath } = await setup();
  const source = join(data.project, '.rulesync', 'skills', 'demo-a');
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'SKILL.md'), `﻿${skill('1').replaceAll('\n', '\r\n')}`);
  const generated = await runtime.runPromise(
    Updates.use((updates) => updates.apply([outdatedPath])),
  );
  expect(generated.failed?.[0]?.error).toContain('rulesync');

  const nested = join(data.project, '.RuleSync', 'skills', 'group', 'demo-a');
  await mkdir(nested, { recursive: true });
  await writeFile(join(nested, 'SKILL.md'), skill('1'));
  await rm(source, { recursive: true });
  await rm(outdatedPath, { recursive: true });
  await symlink(nested, outdatedPath);
  const linked = await runtime.runPromise(Updates.use((updates) => updates.apply([outdatedPath])));
  expect(linked.failed?.[0]?.error).toContain('rulesync');
  expect(await readFile(join(nested, 'SKILL.md'), 'utf8')).toBe(skill('1'));
});
