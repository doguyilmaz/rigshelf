import { assetKinds } from '../api/schemas';
import { foldSearch } from '../core/taxonomy';
import { displayPath, type IndexedAsset } from './asset-index';
import type { AssetPage, AssetQuery, AssetSummary } from './asset-model';

const MAX_PAGE = 200;
type Place = NonNullable<IndexedAsset['installations']>[number];
function matchesPlace(place: Place, query: AssetQuery) {
  return (
    (!query.project || place.projectId === query.project) &&
    (!query.provider || place.provider === query.provider) &&
    (!query.scope || query.scope === 'all' || place.scope === query.scope)
  );
}
function matchingLocations(member: IndexedAsset, query: AssetQuery): IndexedAsset {
  const all = member.installations;
  if (
    !all?.length ||
    (!query.project && !query.provider && (!query.scope || query.scope === 'all'))
  )
    return member;
  const places = all.filter((place) => matchesPlace(place, query));
  if (places.length === all.length) return member;
  const projectIds = [...new Set(places.flatMap((place) => place.projectId ?? []))];
  const providers = [...new Set(places.map((place) => place.provider))];
  return {
    ...member,
    installations: places,
    summary: {
      ...member.summary,
      projectIds,
      provider: providers.length === 1 ? providers[0] : undefined,
      providers,
      installCount: places.length,
      scope: places.some((place) => place.scope === 'global') ? 'global' : 'project',
    },
  };
}

function matches(asset: IndexedAsset, query: AssetQuery, terms: string[]) {
  const item = asset.summary;
  if (query.kitEligible && (!item.entryId || (item.kind !== 'skill' && item.kind !== 'mcp')))
    return false;
  if (!query.archived && item.archived) return false;
  if (!query.bundled && item.bundled) return false;
  if (
    asset.installations &&
    (query.project || query.provider || (query.scope && query.scope !== 'all'))
  ) {
    if (query.scope === 'library') {
      if (asset.installations.length || query.project || query.provider) return false;
    } else if (!asset.installations.some((place) => matchesPlace(place, query))) return false;
  } else {
    if (query.project && !item.projectIds.includes(query.project)) return false;
    if (query.provider && item.provider !== query.provider) return false;
    if (query.scope && query.scope !== 'all' && item.scope !== query.scope) return false;
  }
  if (query.state && query.state !== 'all' && item.state !== query.state) return false;
  return terms.every((term) => asset.search.includes(term));
}

export function queryAssets(index: IndexedAsset[], query: AssetQuery): AssetPage {
  const terms = foldSearch(query.q ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 12);
  const offset = Math.max(0, query.offset ?? 0);
  const limit = Math.min(MAX_PAGE, Math.max(1, query.limit ?? 60));
  if (query.view) return queryLibrary(index, query, terms, offset, limit);
  const kinds: Record<string, number> = {};
  const shelfCounts: Record<string, number> = {};
  const items: AssetSummary[] = [];
  let total = 0;
  for (const asset of index) {
    if (!matches(asset, query, terms)) continue;
    const { kind, shelves } = asset.summary;
    const matchKind = !query.kind || query.kind === 'all' || query.kind === kind;
    const matchShelf = !query.shelf || query.shelf === 'all' || shelves.includes(query.shelf);
    if (matchShelf) kinds[kind] = (kinds[kind] ?? 0) + 1;
    if (matchKind) for (const shelf of shelves) shelfCounts[shelf] = (shelfCounts[shelf] ?? 0) + 1;
    if (matchKind && matchShelf) {
      if (total >= offset && items.length < limit) items.push(asset.summary);
      total++;
    }
  }
  return {
    items,
    total,
    offset,
    limit,
    counts: { kinds, shelves: shelfCounts },
  };
}

const localFiles = { id: 'inventory:local-files', name: 'Local files' };
const savedDirectives = { id: 'inventory:directives', name: 'Saved directives' };

/** The default Library view for every project in a single pass over its index. */
export function projectFamilies(index: readonly IndexedAsset[]) {
  const families = new Map<string, Set<string>>();
  for (const asset of index) {
    for (const member of asset.snapshots ?? [asset]) {
      if (member.summary.archived || member.summary.bundled) continue;
      for (const projectId of member.summary.projectIds) {
        const seen = families.get(projectId);
        const id = member.family ?? member.summary.id;
        if (seen) seen.add(id);
        else families.set(projectId, new Set([id]));
      }
    }
  }
  return families;
}

export function familySummary(id: string, members: IndexedAsset[]): AssetSummary {
  const first = members[0]!.summary;
  if (members.length === 1 && first.installCount <= 1) return first;
  const summaries = members.map((member) => member.summary);
  const projectIds = [...new Set(summaries.flatMap((summary) => summary.projectIds))];
  const sources = new Set(summaries.map((summary) => summary.source?.id));
  const states = summaries.map((summary) => summary.state);
  return {
    id,
    familyId: id,
    providers: [
      ...new Set(
        members.flatMap((member) => member.installations?.map((place) => place.provider) ?? []),
      ),
    ].sort(),
    kind: first.kind,
    name: members[0]!.familyName ?? first.name,
    description: summaries.find((summary) => summary.description)?.description ?? '',
    source: sources.size === 1 ? first.source : undefined,
    shelves: [...new Set(summaries.flatMap((summary) => summary.shelves))],
    technologies: [...new Set(summaries.flatMap((summary) => summary.technologies))],
    projectIds,
    scope: summaries.some((summary) => summary.scope === 'global')
      ? 'global'
      : projectIds.length
        ? 'project'
        : 'library',
    installCount: summaries.reduce((total, summary) => total + summary.installCount, 0),
    versionCount: new Set(summaries.flatMap((summary) => summary.digest ?? [])).size,
    state: (['update', 'edited', 'current', 'unknown'] as const).find((state) =>
      states.includes(state),
    ),
    flagged: summaries.some((summary) => summary.flagged),
    custom: summaries.every((summary) => summary.custom),
    archived: summaries.every((summary) => summary.archived),
    bundled: summaries.every((summary) => summary.bundled),
  };
}

/** Across all kinds, Skills, MCP and Plugins lead and settings files trail; names stay sorted within a kind. */
function kindFirst(families: [string, IndexedAsset[]][], query: AssetQuery) {
  if (query.kind && query.kind !== 'all') return families;
  const rank = ([, group]: [string, IndexedAsset[]]) => assetKinds.indexOf(group[0]!.summary.kind);
  return families.sort((left, right) => rank(left) - rank(right));
}

function queryLibrary(
  index: IndexedAsset[],
  query: AssetQuery,
  terms: string[],
  offset: number,
  limit: number,
): AssetPage {
  const families = new Map<string, IndexedAsset[]>();
  const sourceFamilies = new Map<string, { id: string; name: string; families: Set<string> }>();
  const clients = new Set<string>();
  const kindFamilies = new Map<string, Set<string>>();
  const shelfFamilies = new Map<string, Set<string>>();
  const count = (counts: Map<string, Set<string>>, key: string, family: string) => {
    const seen = counts.get(key) ?? new Set<string>();
    seen.add(family);
    counts.set(key, seen);
  };
  for (const asset of index) {
    for (const member of asset.snapshots ?? [asset]) {
      const family = member.family ?? member.summary.id;
      if (query.view === 'members' && family !== query.family) continue;
      if (
        query.view === 'families' &&
        !query.kitEligible &&
        !member.summary.archived &&
        (query.bundled || !member.summary.bundled)
      ) {
        for (const place of member.installations ?? [])
          if (!query.project || place.projectId === query.project) clients.add(place.provider);
      }
      const origins = member.origins ?? [member.summary.ruleId ? savedDirectives : localFiles];
      if (query.view === 'families' && query.source && !sourceFamilies.has(query.source)) {
        const selected = origins.find((origin) => origin.id === query.source);
        if (selected) sourceFamilies.set(selected.id, { ...selected, families: new Set() });
      }
      if (!matches(member, query, terms)) continue;
      const { kind, shelves } = member.summary;
      const matchSource = !query.source || origins.some((origin) => origin.id === query.source);
      const matchKind = !query.kind || query.kind === 'all' || query.kind === kind;
      const matchShelf = !query.shelf || query.shelf === 'all' || shelves.includes(query.shelf);
      if (query.view === 'families') {
        if (matchSource && matchShelf) count(kindFamilies, kind, family);
        if (matchSource && matchKind)
          for (const shelf of shelves) count(shelfFamilies, shelf, family);
        if (matchKind && matchShelf)
          for (const origin of origins) {
            const source = sourceFamilies.get(origin.id) ?? {
              ...origin,
              families: new Set<string>(),
            };
            source.families.add(family);
            sourceFamilies.set(origin.id, source);
          }
      }
      if (!matchSource || !matchKind || !matchShelf) continue;
      const members = families.get(family) ?? [];
      members.push(matchingLocations(member, query));
      families.set(family, members);
    }
  }
  const facetCounts = (counts: Map<string, Set<string>>) =>
    Object.fromEntries([...counts].map(([key, values]) => [key, values.size]));
  const members = query.view === 'members' ? (families.get(query.family ?? '') ?? []) : undefined;
  const items = members
    ? members.slice(offset, offset + limit).map(({ summary, installations, origins }) => ({
        ...summary,
        sourceNames: [...new Set(origins?.map((origin) => origin.name))],
        places: installations?.map(({ projectId, provider, path }) => ({
          projectId,
          provider,
          path: displayPath(path),
        })),
      }))
    : kindFirst([...families], query)
        .slice(offset, offset + limit)
        .map(([id, group]) =>
          query.kitEligible && group.length === 1 ? group[0]!.summary : familySummary(id, group),
        );
  return {
    items,
    total: members?.length ?? families.size,
    offset,
    limit,
    counts: { kinds: facetCounts(kindFamilies), shelves: facetCounts(shelfFamilies) },
    clients: clients.size ? [...clients].sort() : undefined,
    sources: [...sourceFamilies.values()]
      .map(({ id, name, families }) => ({ id, name, count: families.size }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  };
}
