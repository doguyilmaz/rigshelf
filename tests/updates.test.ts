import { afterEach, expect, test } from 'bun:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Layer, ManagedRuntime } from 'effect';
import { saveSkill } from '../src/core/ingest';
import type { Source } from '../src/core/model';
import { Catalog } from '../src/services/Catalog';
import { Secrets } from '../src/services/Secrets';
import { Updates } from '../src/services/Updates';
import { updateGroups } from '../src/services/update-status';
import { fixture } from './helpers';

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
  data.store.db
    .query('UPDATE entries SET data = json_set(data, "$.updatedAt", ?) WHERE id = ?')
    .run('2026-01-01T00:00:00.000Z', older.id);
  data.store.db
    .query('UPDATE entries SET data = json_set(data, "$.updatedAt", ?) WHERE id = ?')
    .run('2026-02-01T00:00:00.000Z', newer.id);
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

test('saves the update policy and counts installed copies per state', async () => {
  const { runtime } = await setup();
  const policy = await runtime.runPromise(
    Updates.use((updates) => updates.setPolicy({ mode: 'auto', checkEveryHours: 0 })),
  );
  expect(policy.mode).toBe('auto');
  const list = await runtime.runPromise(Updates.use((updates) => updates.list()));
  expect(list.counts).toEqual({ update: 1, edited: 1, current: 0 });
});
