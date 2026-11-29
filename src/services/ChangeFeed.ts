import { Context, Effect, Layer } from 'effect';
import { now } from '../core/safety';
import { Assets } from './Assets';
import type { IndexedAsset } from './asset-index';
import type { AssetKind, AssetSummary } from './asset-model';
import { Catalog } from './Catalog';

interface Baseline {
  id: 'main';
  version?: number;
  seenAt: string;
  assets: Record<string, { signature: string; name: string; kind: AssetKind }>;
}

export interface ChangeSet {
  since: string;
  added: AssetSummary[];
  changed: AssetSummary[];
  removed: { id: string; name: string; kind: AssetKind }[];
  counts: { added: number; changed: number; removed: number };
}

const MAX_LISTED = 200;

const BASELINE_VERSION = 2;

function signature(asset: IndexedAsset): string {
  const item = asset.summary;
  if (item.installSignature !== undefined) return item.installSignature;
  return [
    item.entryId ?? item.documentId ?? item.ruleId,
    item.installCount,
    item.versionCount,
  ].join(':');
}

function snapshot(index: readonly IndexedAsset[]): Baseline['assets'] {
  const assets: Baseline['assets'] = {};
  for (const asset of index)
    assets[asset.summary.id] = {
      signature: signature(asset),
      name: asset.summary.name,
      kind: asset.summary.kind,
    };
  return assets;
}

export class ChangeFeed extends Context.Service<
  ChangeFeed,
  {
    /** What appeared, changed or disappeared since the owner last marked the inbox as seen. */
    readonly changes: () => Effect.Effect<ChangeSet>;
    readonly markSeen: () => Effect.Effect<void>;
  }
>()('rigshelf/services/ChangeFeed') {
  static readonly layer = Layer.effect(
    ChangeFeed,
    Effect.gen(function* () {
      const assets = yield* Assets;
      const { store } = yield* Catalog;
      const save = (index: readonly IndexedAsset[]): Baseline => {
        const baseline: Baseline = {
          id: 'main',
          version: BASELINE_VERSION,
          seenAt: now(),
          assets: snapshot(index),
        };
        store.put('inbox-baseline', baseline);
        return baseline;
      };
      return ChangeFeed.of({
        changes: Effect.fn('ChangeFeed.changes')(function* () {
          const index = yield* assets.all();
          const stored = store.get<Baseline>('inbox-baseline', 'main');
          // An older baseline format would mark everything changed once; start fresh instead.
          const baseline = stored?.version === BASELINE_VERSION ? stored : save(index);
          const added: AssetSummary[] = [];
          const changed: AssetSummary[] = [];
          const present = new Set<string>();
          for (const asset of index) {
            const previous = baseline.assets[asset.summary.id];
            present.add(asset.summary.id);
            if (!previous) added.push(asset.summary);
            else if (previous.signature !== signature(asset)) changed.push(asset.summary);
          }
          const removed = Object.entries(baseline.assets)
            .filter(([id]) => !present.has(id))
            .map(([id, value]) => ({ id, name: value.name, kind: value.kind }));
          return {
            since: baseline.seenAt,
            added: added.slice(0, MAX_LISTED),
            changed: changed.slice(0, MAX_LISTED),
            removed: removed.slice(0, MAX_LISTED),
            counts: { added: added.length, changed: changed.length, removed: removed.length },
          };
        }),
        markSeen: Effect.fn('ChangeFeed.markSeen')(function* () {
          save(yield* assets.all());
        }),
      });
    }),
  );
}
