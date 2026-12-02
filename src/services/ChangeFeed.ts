import { Context, Effect, Layer } from 'effect';
import { hash, now } from '../core/safety';
import { Assets } from './Assets';
import type { IndexedAsset } from './asset-index';
import type { AssetKind, AssetSummary } from './asset-model';
import { familySummary } from './asset-query';
import { Catalog } from './Catalog';

interface Baseline {
  id: 'main';
  version?: number;
  seenAt: string;
  assets: Record<
    string,
    {
      signature: string;
      name: string;
      kind: AssetKind;
      families?: string[];
      detailSignature?: string;
    }
  >;
}

export type { ChangeSet } from '../api/schemas';

import type { ChangeSet } from '../api/schemas';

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
  for (const asset of index) {
    const members = asset.snapshots ?? [asset];
    const details = asset.snapshots
      ? asset.snapshots
          .map(({ summary, origins }) =>
            JSON.stringify([summary.id, ...(origins ?? []).map((origin) => origin.id).sort()]),
          )
          .sort()
      : asset.location
        ? (asset.installations ?? [])
            .map(({ path, provider, projectId }) => JSON.stringify([projectId, provider, path]))
            .sort()
        : undefined;
    assets[asset.summary.id] = {
      signature: signature(asset),
      name: asset.summary.name,
      kind: asset.summary.kind,
      families: [...new Set(members.map((member) => member.family ?? member.summary.id))],
      detailSignature: details ? hash(JSON.stringify(details)) : asset.summary.digest,
    };
  }
  return assets;
}

/** Compare the original observations before rolling notifications up to Library rows.
 * Older baselines know concrete IDs. Resolve surviving records against the current index.
 */
function changesSince(index: readonly IndexedAsset[], baseline: Baseline): ChangeSet {
  const current = snapshot(index);
  const groups = new Map<string, IndexedAsset[]>();
  for (const asset of index)
    for (const member of asset.snapshots ?? [asset]) {
      const key = member.family ?? member.summary.id;
      const group = groups.get(key) ?? [];
      group.push(member);
      groups.set(key, group);
    }
  const before = new Map<string, { name: string; kind: AssetKind }>();
  const touched = new Set<string>();
  for (const [id, prior] of Object.entries(baseline.assets)) {
    const next = current[id];
    const families = prior.families ?? next?.families ?? [id];
    for (const key of families) before.set(key, prior);
    if (
      !next ||
      prior.signature !== next.signature ||
      (prior.detailSignature !== undefined && next.detailSignature !== prior.detailSignature) ||
      (prior.families &&
        (families.length !== next.families?.length ||
          families.some((key) => !next.families?.includes(key))))
    ) {
      for (const key of [...families, ...(next?.families ?? [])]) touched.add(key);
    }
  }
  for (const [id, record] of Object.entries(current)) {
    if (!baseline.assets[id]) for (const key of record.families ?? []) touched.add(key);
  }
  const added: AssetSummary[] = [];
  const changed: AssetSummary[] = [];
  for (const [key, members] of groups) {
    if (touched.has(key)) (before.has(key) ? changed : added).push(familySummary(key, members));
  }
  const removed = [...before]
    .filter(([key]) => !groups.has(key))
    .map(([id, value]) => ({ id, name: value.name, kind: value.kind }));
  return {
    since: baseline.seenAt,
    added: added.slice(0, MAX_LISTED),
    changed: changed.slice(0, MAX_LISTED),
    removed: removed.slice(0, MAX_LISTED),
    counts: { added: added.length, changed: changed.length, removed: removed.length },
  };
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
          return changesSince(index, baseline);
        }),
        markSeen: Effect.fn('ChangeFeed.markSeen')(function* () {
          save(yield* assets.all());
        }),
      });
    }),
  );
}
