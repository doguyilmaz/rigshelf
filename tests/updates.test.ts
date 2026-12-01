import { afterEach, expect, test } from 'bun:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Layer, ManagedRuntime } from 'effect';
import { saveSkill } from '../src/core/ingest';
import type { Project, Source } from '../src/core/model';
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
      projectId: null,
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
