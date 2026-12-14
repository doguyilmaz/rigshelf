import { Context, Effect, Layer } from 'effect';
import type { AiFileInventory } from '../core/ai-files';
import type { Rule } from '../core/model';
import { projectCounts } from '../core/workbench-state';
import { buildAssetIndex, type IndexedAsset } from './asset-index';
import type { AssetPage, AssetQuery, AssetSummary } from './asset-model';
import { projectFamilies, queryAssets } from './asset-query';
import { Catalog } from './Catalog';

interface CachedIndex {
  revision: string;
  index: IndexedAsset[];
  byId: Map<string, IndexedAsset>;
  counts?: ReturnType<typeof projectCounts>;
}

export class Assets extends Context.Service<
  Assets,
  {
    readonly query: (query: AssetQuery) => Effect.Effect<AssetPage>;
    readonly get: (id: string) => Effect.Effect<AssetSummary | undefined>;
    readonly indexed: (id: string) => Effect.Effect<IndexedAsset | undefined>;
    readonly all: () => Effect.Effect<readonly IndexedAsset[]>;
    readonly projectCounts: () => Effect.Effect<ReturnType<typeof projectCounts>>;
  }
>()('rigshelf/services/Assets') {
  static readonly layer = Layer.effect(
    Assets,
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      let cached: CachedIndex | undefined;
      const index = Effect.sync((): CachedIndex => {
        const revision = catalog.revision();
        if (cached?.revision === revision) return cached;
        const { store } = catalog;
        const built = buildAssetIndex({
          entries: store.entries(true),
          sources: store.sources(),
          installations: store.installations(),
          projects: store.projects(),
          globalFiles: store.get<AiFileInventory>('global-ai-inventory', 'main')?.files ?? [],
          rules: store.list<Rule>('rule'),
        });
        cached = {
          revision,
          index: built,
          byId: new Map(
            built
              .flatMap((asset) => [asset, ...(asset.snapshots ?? [])])
              .map((asset) => [asset.summary.id, asset]),
          ),
        };
        return cached;
      });
      return Assets.of({
        query: Effect.fn('Assets.query')(function* (query: AssetQuery) {
          return queryAssets((yield* index).index, query);
        }),
        get: Effect.fn('Assets.get')(function* (id: string) {
          return (yield* index).byId.get(id)?.summary;
        }),
        indexed: Effect.fn('Assets.indexed')(function* (id: string) {
          return (yield* index).byId.get(id);
        }),
        all: () => Effect.map(index, (value) => value.index),
        projectCounts: () =>
          Effect.map(index, (value) => {
            value.counts ??= projectCounts(catalog.store, projectFamilies(value.index));
            return value.counts;
          }),
      });
    }),
  );
}
