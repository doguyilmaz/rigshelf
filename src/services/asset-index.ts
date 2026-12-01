import { homedir } from 'node:os';
import { basename } from 'node:path';
import { libraryItems } from '../core/library';
import type { DocumentLocation, Entry, Installation, Project, Rule, Source } from '../core/model';
import { usageLocations } from '../core/plugin-evidence';
import { classifyEntry, foldSearch, technologies } from '../core/taxonomy';
import type { AssetKind, AssetPage, AssetQuery, AssetScope, AssetSummary } from './asset-model';
import { shelvesFor } from './shelves';
import { lockEvidence, updateGroups } from './update-status';

export interface AssetIndexInput {
  entries: Omit<Entry, 'body'>[];
  sources: Source[];
  installations: Installation[];
  projects: Project[];
  globalFiles: DocumentLocation[];
  rules: Rule[];
}

export interface IndexedAsset {
  summary: AssetSummary;
  search: string;
  location?: DocumentLocation;
  installations?: Installation[];
}

const techLabels = new Map(technologies.map((item) => [item.id, item.label]));
const home = homedir();

export function displayPath(path: string): string {
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

function classify(name: string, tags: string[]) {
  return classifyEntry({ name, tags });
}

function searchText(summary: AssetSummary): string {
  return foldSearch(
    [
      summary.name,
      summary.description,
      summary.kind,
      summary.provider,
      summary.path,
      summary.source?.name,
      summary.source?.url,
      ...summary.shelves,
      ...summary.technologies.map((id) => techLabels.get(id) ?? id),
    ]
      .filter(Boolean)
      .join(' '),
  );
}

function entryAssets(input: AssetIndexInput): IndexedAsset[] {
  const flagged = (entry: Omit<Entry, 'body'>) =>
    entry.findings.some((finding) => finding.level !== 'info');
  const rank = { update: 3, edited: 2, current: 1, unknown: 0 } as const;
  const stateByEntry = new Map<string, keyof typeof rank>();
  for (const group of updateGroups(
    input.entries,
    input.sources,
    input.installations,
    lockEvidence(input.projects, input.installations),
  ))
    for (const install of group.installs) {
      const previous = stateByEntry.get(install.entryId);
      if (!previous || rank[install.state] > rank[previous])
        stateByEntry.set(install.entryId, install.state);
    }
  return libraryItems(input, 'all').map((item) => {
    const { entry } = item;
    const described = classify(`${entry.name} ${entry.description}`, entry.tags);
    const installs = usageLocations(item.locations);
    const projectIds = [...new Set(installs.flatMap((location) => location.projectId ?? []))];
    const summary: AssetSummary = {
      id: `entry:${item.key}`,
      kind: entry.kind as AssetKind,
      name: entry.name,
      description: entry.description,
      shelves: shelvesFor(described, entry.tags),
      technologies: item.classification.technologies,
      source: item.source && {
        id: item.source.id,
        name: item.source.name,
        url: item.source.url || undefined,
        type: item.source.type,
      },
      scope: installs.some((location) => location.scope === 'global')
        ? 'global'
        : projectIds.length
          ? 'project'
          : 'library',
      projectIds,
      installCount: installs.length,
      versionCount: item.versions.length,
      entryId: entry.id,
      custom: entry.custom,
      archived: item.versions.every((version) => version.archived),
      flagged: flagged(entry),
      bundled: false,
      updatedAt: entry.updatedAt,
      installSignature: item.locations
        .map((location) => `${location.path}=${location.entryId}`)
        .sort()
        .join('|'),
      state: item.versions
        .map((version) => stateByEntry.get(version.id))
        .reduce<keyof typeof rank | undefined>(
          (best, value) => (value && (!best || rank[value] > rank[best]) ? value : best),
          undefined,
        ),
    };
    const paths = item.locations.map((location) => location.path).join(' ');
    return {
      summary,
      installations: installs,
      search: [searchText(summary), item.search, foldSearch(paths)].join(' '),
    };
  });
}

function documentName(location: DocumentLocation): string {
  const file = basename(location.relativePath || location.path);
  if (location.kind === 'instruction' || location.kind === 'config') return file;
  return file.replace(/\.(md|mdc|json|jsonc|toml|ya?ml)$/i, '') || file;
}

/** Plugin caches look like …/plugins/cache/<marketplace>/<plugin>/<version>/…; marketplaces like …/marketplaces/<name>/plugins/<plugin>/…. */
function pluginName(path: string): string | undefined {
  const parts = path.split('/');
  const cache = parts.lastIndexOf('cache');
  if (cache >= 0 && parts[cache + 2]) return parts[cache + 2];
  const plugins = parts.lastIndexOf('plugins');
  if (plugins >= 0 && parts[plugins + 1] && parts[plugins + 1] !== 'cache')
    return parts[plugins + 1];
  return undefined;
}

function documentAssets(input: AssetIndexInput): IndexedAsset[] {
  const byPath = new Map<string, { location: DocumentLocation; projects: Set<string> }>();
  const remember = (location: DocumentLocation, project?: Project) => {
    if (location.kind === 'plugin') return;
    const key = location.canonicalPath || location.path;
    const current = byPath.get(key) ?? { location, projects: new Set<string>() };
    if (project && location.scope !== 'global') current.projects.add(project.id);
    byPath.set(key, current);
  };
  const projectsById = new Map(input.projects.map((project) => [project.id, project]));
  for (const project of input.projects) {
    for (const location of [
      ...(project.documentLocations ?? []),
      ...(project.aiFileLocations ?? []),
    ])
      remember(location, project);
  }
  for (const location of input.globalFiles) remember(location);
  const result: IndexedAsset[] = [];
  for (const [key, { location, projects }] of byPath) {
    const projectIds = [...projects];
    const stacks = projectIds.flatMap((id) => projectsById.get(id)?.stacks ?? []);
    const bundled = location.provider.endsWith('-plugin');
    const plugin = bundled ? pluginName(location.path) : undefined;
    const name = documentName(location);
    const classification = classify(`${name} ${location.relativePath}`, stacks);
    const scope: AssetScope = location.scope === 'global' ? 'global' : 'project';
    const owner = projectIds.length === 1 ? projectsById.get(projectIds[0])?.name : undefined;
    const summary: AssetSummary = {
      id: `doc:${key}`,
      kind: location.kind as AssetKind,
      name,
      description: plugin
        ? `${plugin}: ${location.relativePath}`
        : owner
          ? `${owner}: ${location.relativePath.split('/').slice(-2).join('/')}`
          : displayPath(location.path),
      shelves: shelvesFor(classification, []),
      technologies: classification.technologies,
      scope,
      provider: location.provider,
      path: displayPath(location.path),
      projectIds,
      installCount: 1,
      versionCount: 1,
      documentId: location.id,
      custom: true,
      archived: false,
      flagged: false,
      bundled,
    };
    result.push({ summary, search: searchText(summary), location });
  }
  return result;
}

function ruleAssets(input: AssetIndexInput): IndexedAsset[] {
  return input.rules.map((rule) => {
    const classification = classify(`${rule.name} ${rule.scope}`, []);
    const summary: AssetSummary = {
      id: `rule:${rule.id}`,
      kind: 'rule',
      name: rule.name,
      description:
        rule.content
          .split('\n')
          .find((line) => line.trim() && !line.startsWith('#'))
          ?.trim()
          .slice(0, 200) ?? rule.scope,
      shelves: shelvesFor(classification, []),
      technologies: classification.technologies,
      scope: 'library',
      projectIds: [],
      installCount: 0,
      versionCount: 1,
      ruleId: rule.id,
      custom: true,
      archived: !rule.enabled,
      flagged: false,
      bundled: false,
    };
    return { summary, search: searchText(summary) };
  });
}

export function buildAssetIndex(input: AssetIndexInput): IndexedAsset[] {
  return [...entryAssets(input), ...ruleAssets(input), ...documentAssets(input)].sort(
    (left, right) =>
      left.summary.name.localeCompare(right.summary.name) ||
      left.summary.id.localeCompare(right.summary.id),
  );
}

const MAX_PAGE = 200;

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
    } else if (
      !asset.installations.some(
        (location) =>
          (!query.project || location.projectId === query.project) &&
          (!query.provider || location.provider === query.provider) &&
          (!query.scope || query.scope === 'all' || location.scope === query.scope),
      )
    )
      return false;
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
