import { afterEach, expect, test } from 'bun:test';
import { Layer, ManagedRuntime } from 'effect';
import type { Preset } from '../src/core/model';
import { seed } from '../src/core/seeds';
import { Catalog } from '../src/services/Catalog';
import { Kits } from '../src/services/Kits';
import { fixture, sampleSkill } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test('creates a kit under a category, pins items and removes them again', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const skill = sampleSkill(data.store, 'expo-animations');
  const runtime = ManagedRuntime.make(Kits.layer.pipe(Layer.provide(Catalog.layer(data.store))));
  cleanups.push(() => runtime.dispose());
  const kit = await runtime.runPromise(
    Kits.use((kits) =>
      kits.create({
        name: 'Expo motion',
        description: 'Animations',
        parentId: 'mobile',
        stacks: ['expo'],
      }),
    ),
  );
  expect(kit.shelf).toBe('mobile');
  await runtime.runPromise(Kits.use((kits) => kits.pin(kit.id, [skill.id], [])));
  const items = await runtime.runPromise(Kits.use((kits) => kits.items(kit.id)));
  expect(items.find((item) => item.entryId === skill.id)?.pinned).toBe(true);
  await runtime.runPromise(Kits.use((kits) => kits.pin(kit.id, [], [skill.id])));
  const after = await runtime.runPromise(Kits.use((kits) => kits.items(kit.id)));
  expect(after.some((item) => item.entryId === skill.id)).toBe(false);
});

test('mobile release kit matches saved assets and its one-time seed respects local choices', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const { store } = data;
  const kit = store.get<Preset>('preset', 'mobile-release-insights')!;
  const skill = sampleSkill(store, 'eas-update-insights');
  const runtime = ManagedRuntime.make(Kits.layer.pipe(Layer.provide(Catalog.layer(store))));
  cleanups.push(() => runtime.dispose());
  const list = await runtime.runPromise(Kits.use((kits) => kits.list()));
  expect(list.find((item) => item.id === kit.id)?.shelf).toBe('mobile');
  const items = await runtime.runPromise(Kits.use((kits) => kits.items(kit.id)));
  expect(items.some((item) => item.entryId === skill.id)).toBe(true);
  expect(store.installations()).toEqual([]);
  store.remove('meta', 'seed-mobile-release-v1');
  store.put('preset', { ...kit, name: 'My release kit' });
  seed(store);
  expect(store.get<Preset>('preset', kit.id)?.name).toBe('My release kit');
  store.remove('preset', kit.id);
  seed(store);
  expect(store.get('preset', kit.id)).toBeUndefined();
});
