import { afterEach, expect, test } from 'bun:test';
import { detectProject } from '../src/core/detect';
import type { Preset } from '../src/core/model';
import { recommend } from '../src/core/recommend';
import type { Store } from '../src/core/store';
import { fixture, sampleSkill, setUpdatedAt } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
async function setup() {
  const value = await fixture();
  cleanups.push(value.cleanup);
  return value;
}

function published(store: Store, name: string) {
  const entry = { ...sampleSkill(store, name), sourceId: 'sample-publisher', custom: false };
  store.saveEntry(entry);
  return entry;
}

test('custom Skills and hand-authored partial selectors stay available', async () => {
  const { store, project } = await setup();
  const handMade = ['bun-testing', 'bun-release', 'bun-debugging'].map((name) =>
    sampleSkill(store, name),
  );
  const preset = store.get<Preset>('preset', 'bun-hono')!;
  store.put('preset', { ...preset, id: 'mine', parentId: null, selectors: ['bu'] });
  const result = recommend(store, await detectProject(project), 'mine');
  expect(result.recommendations.map((item) => item.entry.id)).toEqual(
    expect.arrayContaining(handMade.map((item) => item.id)),
  );
  expect(result.missing).toEqual([]);
});

test('source families leave room for other technologies and ties survive a refresh', async () => {
  const { store, project } = await setup();
  const alternatives = Array.from({ length: 24 }, (_, index) =>
    published(store, `bun-utility-${index}`),
  );
  const generic = published(store, 'bun-guide');
  const other = published(store, 'bun-quickstart');
  other.sourceId = 'other-source';
  store.saveEntry(other);
  const second = published(store, 'hono-middleware');
  const unrelated = published(store, 'bundle-analyzer');
  const detected = await detectProject(project, 'bun');
  const picks = () => recommend(store, detected, 'bun-hono').recommendations;
  setUpdatedAt(store, alternatives[0]!.id, '2030-01-01');
  expect(
    picks()
      .filter((x) => x.selected)
      .map((x) => x.entry.id),
  ).toEqual([generic.id, second.id]);
  expect(picks().map((x) => x.entry.id)).toContain(other.id);
  expect(picks().map((x) => x.entry.id)).not.toContain(unrelated.id);
  expect(picks()).toHaveLength(3);
  setUpdatedAt(store, alternatives[1]!.id, '2031-01-01');
  expect(
    picks()
      .filter((x) => x.selected)
      .map((x) => x.entry.id),
  ).toEqual([generic.id, second.id]);
  const preset = store.get<Preset>('preset', 'bun-hono')!;
  const pins = alternatives.slice(0, 2).map((item) => item.id);
  store.put('preset', { ...preset, entryIds: pins });
  expect(
    picks()
      .filter((x) => x.selected)
      .map((x) => x.entry.id),
  ).toEqual(expect.arrayContaining(pins));
  expect(picks().map((x) => x.entry.id)).not.toContain(generic.id);
});
test('alternatives across many sources cannot fill the list before another topic', async () => {
  const { store, project } = await setup();
  for (let index = 0; index < 24; index++) {
    const item = published(store, `bun-utility-${index}`);
    item.sourceId = `source-${index}`;
    store.saveEntry(item);
  }
  const hono = published(store, 'hono-middleware');
  const picks = recommend(store, await detectProject(project, 'bun'), 'bun-hono').recommendations;
  expect(picks).toHaveLength(20);
  expect(picks.filter((item) => item.selected).map((item) => item.entry.id)).toContain(hono.id);
});

test('a flagged exact match cannot crowd out a selectable Skill from the same source', async () => {
  const { store, project } = await setup();
  const flagged = published(store, 'bun');
  flagged.findings = [{ level: 'review', message: 'Review first', code: 'review' }];
  store.saveEntry(flagged);
  const clean = published(store, 'bun-guide');
  const picks = recommend(store, await detectProject(project), 'bun-hono').recommendations;
  expect(picks.map((item) => item.entry.id)).toContain(flagged.id);
  expect(picks.filter((item) => item.selected).map((item) => item.entry.id)).toEqual([clean.id]);
});
