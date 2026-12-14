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

test('restoring a removed inherited item brings it back without pinning it', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const skill = sampleSkill(data.store, 'expo-animations');
  const runtime = ManagedRuntime.make(Kits.layer.pipe(Layer.provide(Catalog.layer(data.store))));
  cleanups.push(() => runtime.dispose());
  const create = (name: string, parentId: string) =>
    runtime.runPromise(
      Kits.use((kits) => kits.create({ name, description: '', parentId, stacks: [] })),
    );
  const parent = await create('Motion base', 'mobile');
  await runtime.runPromise(Kits.use((kits) => kits.pin(parent.id, [skill.id], [])));
  const child = await create('Motion app', parent.id);
  const itemOf = async () =>
    (await runtime.runPromise(Kits.use((kits) => kits.items(child.id)))).find(
      (item) => item.entryId === skill.id,
    );
  expect((await itemOf())?.inherited).toBe(true);
  await runtime.runPromise(Kits.use((kits) => kits.pin(child.id, [], [skill.id])));
  expect(await itemOf()).toBeUndefined();
  await runtime.runPromise(Kits.use((kits) => kits.pin(child.id, [], [], [skill.id])));
  const restored = await itemOf();
  expect(restored?.inherited).toBe(true);
  expect(restored?.pinned).toBe(false);
});

test('marks items pinned on the root kit as inherited by every kit below it', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const skill = sampleSkill(data.store, 'expo-animations');
  const runtime = ManagedRuntime.make(Kits.layer.pipe(Layer.provide(Catalog.layer(data.store))));
  cleanups.push(() => runtime.dispose());
  await runtime.runPromise(Kits.use((kits) => kits.pin('base', [skill.id], [])));
  const items = await runtime.runPromise(Kits.use((kits) => kits.items('mobile')));
  const item = items.find((value) => value.entryId === skill.id);
  expect(item?.inherited).toBe(true);
  expect(item?.pinned).toBe(false);
});

test('initializing built-in kits preserves authored presets and later removals', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const { store } = data;
  const expo = store.get<Preset>('preset', 'expo')!;
  store.put('preset', { ...expo, name: 'My Expo kit' });
  store.remove('meta', 'seed-v1');
  store.remove('preset', 'web');
  seed(store);
  expect(store.get<Preset>('preset', 'expo')?.name).toBe('My Expo kit');
  expect(store.get<Preset>('preset', 'web')?.id).toBe('web');
  store.remove('preset', 'expo');
  seed(store);
  expect(store.get('preset', 'expo')).toBeUndefined();
});

test('lists kit rules that match nothing in the Library', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  sampleSkill(data.store, 'expo-animations');
  const runtime = ManagedRuntime.make(Kits.layer.pipe(Layer.provide(Catalog.layer(data.store))));
  cleanups.push(() => runtime.dispose());
  const kit = await runtime.runPromise(
    Kits.use((kits) =>
      kits.create({ name: 'Motion', description: '', parentId: null, stacks: ['expo'] }),
    ),
  );
  const preset = data.store.get<Preset>('preset', kit.id)!;
  data.store.put('preset', {
    ...preset,
    selectors: ['expo-animations', 'reanimated-gestures'],
    entryIds: ['deleted-entry'],
  });
  expect(await runtime.runPromise(Kits.use((kits) => kits.unmatched(kit.id)))).toEqual([
    'reanimated-gestures',
  ]);
});
