export type { KitItem, KitSummary } from '../api/schemas';

import { Context, Effect, Layer, Schema } from 'effect';
import type { KitItem, KitSummary } from '../api/schemas';
import { savePreset } from '../core/definitions';
import type { Preset } from '../core/model';
import { MISSING_PIN_PREFIX, presetChain, recommend } from '../core/recommend';
import { slug } from '../core/safety';
import { classifyEntry } from '../core/taxonomy';
import { Catalog } from './Catalog';
import { shelvesFor } from './shelves';

export class KitError extends Schema.TaggedError<KitError>()('KitError', {
  message: Schema.String,
}) {}

const fail = (message: string) => new KitError({ message });

function shelfOf(preset: Preset, chain: Preset[]): string {
  const stacks = [...new Set(chain.flatMap((preset) => preset.stacks))];
  const name = chain.map((preset) => preset.name).join(' ');
  const shelves = shelvesFor(classifyEntry({ name: `${name} ${stacks.join(' ')}`, tags: [] }), []);
  return preset.parentId === null && !stacks.length ? 'general' : shelves[0];
}

export class Kits extends Context.Service<
  Kits,
  {
    readonly list: () => Effect.Effect<KitSummary[]>;
    readonly items: (id: string) => Effect.Effect<KitItem[], KitError>;
    readonly unmatched: (id: string) => Effect.Effect<string[], KitError>;
    readonly pin: (
      id: string,
      add: string[],
      remove: string[],
      restore?: string[],
    ) => Effect.Effect<KitSummary, KitError>;
    readonly create: (input: {
      name: string;
      description: string;
      parentId: string | null;
      stacks: string[];
    }) => Effect.Effect<KitSummary, KitError>;
  }
>()('rigshelf/services/Kits') {
  static readonly layer = Layer.effect(
    Kits,
    Effect.gen(function* () {
      const { store } = yield* Catalog;
      const summary = (preset: Preset): KitSummary => {
        const chain = presetChain(store, preset.id);
        const parent = preset.parentId ? store.get<Preset>('preset', preset.parentId) : undefined;
        return {
          id: preset.id,
          name: preset.name,
          description: preset.description,
          parentId: preset.parentId,
          parentName: parent?.name,
          shelf: shelfOf(preset, chain),
          stacks: [...new Set(chain.flatMap((item) => item.stacks))],
          pinned: new Set(chain.flatMap((item) => item.entryIds)).size,
          rules: new Set(chain.flatMap((item) => item.selectors)).size,
        };
      };
      const load = (id: string) => {
        const preset = store.get<Preset>('preset', id);
        return preset ? Effect.succeed(preset) : Effect.fail(fail('That kit no longer exists.'));
      };
      const preview = (preset: Preset, chain: Preset[]) =>
        Effect.try({
          try: () =>
            recommend(
              store,
              {
                id: `kit-preview-${preset.id}`,
                name: preset.name,
                path: '/',
                stacks: [...new Set(chain.flatMap((item) => item.stacks))],
                dependencies: [],
                providers: [],
                documents: [],
                detectedAt: '',
                requirements: '',
              },
              preset.id,
            ),
          catch: () => fail('Could not work out this kit’s contents.'),
        });
      return Kits.of({
        list: () =>
          Effect.sync(() =>
            store
              .list<Preset>('preset')
              .map(summary)
              .sort((left, right) => left.name.localeCompare(right.name)),
          ),
        items: Effect.fn('Kits.items')(function* (id: string) {
          const preset = yield* load(id);
          const chain = presetChain(store, preset.id);
          const own = new Set(preset.entryIds);
          const inherited = new Set(chain.slice(0, -1).flatMap((item) => item.entryIds));
          const result = yield* preview(preset, chain);
          return result.recommendations
            .filter(
              (item) => item.selected || own.has(item.entry.id) || inherited.has(item.entry.id),
            )
            .map((item) => ({
              entryId: item.entry.id,
              name: item.entry.name,
              kind: item.entry.kind,
              description: item.entry.description,
              pinned: own.has(item.entry.id),
              inherited: inherited.has(item.entry.id) && !own.has(item.entry.id),
              reasons: item.reasons,
            }));
        }),
        unmatched: Effect.fn('Kits.unmatched')(function* (id: string) {
          const preset = yield* load(id);
          const result = yield* preview(preset, presetChain(store, preset.id));
          return result.missing.filter((item) => !item.startsWith(MISSING_PIN_PREFIX));
        }),
        pin: Effect.fn('Kits.pin')(function* (
          id: string,
          add: string[],
          remove: string[],
          restore: string[] = [],
        ) {
          const preset = yield* load(id);
          for (const entryId of add)
            if (!store.entry(entryId))
              return yield* fail('One of the items is no longer in your library.');
          const entryIds = [
            ...new Set([...preset.entryIds.filter((value) => !remove.includes(value)), ...add]),
          ];
          const excludedIds = [
            ...new Set([
              ...preset.excludedIds.filter(
                (value) => !add.includes(value) && !restore.includes(value),
              ),
              ...remove,
            ]),
          ];
          const saved = yield* Effect.try({
            try: () =>
              savePreset(store, { ...preset, entryIds, excludedIds }, { expected: preset }),
            catch: (error) =>
              fail(error instanceof Error ? error.message : 'Could not save the kit.'),
          });
          return summary(saved);
        }),
        create: Effect.fn('Kits.create')(function* (input) {
          const id = slug(input.name).slice(0, 60) || 'kit';
          const saved = yield* Effect.try({
            try: () =>
              savePreset(
                store,
                {
                  id,
                  name: input.name,
                  description: input.description,
                  parentId: input.parentId,
                  stacks: input.stacks,
                  selectors: [],
                  entryIds: [],
                  excludedIds: [],
                  providers: store.settings().defaultProviders,
                },
                { createOnly: true },
              ),
            catch: (error) =>
              fail(error instanceof Error ? error.message : 'Could not create the kit.'),
          });
          return summary(saved);
        }),
      });
    }),
  );
}
