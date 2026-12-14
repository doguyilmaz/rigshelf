import { homedir } from 'node:os';
import { basename, relative } from 'node:path';
import { libraryItems } from '../core/library';
import type { DocumentLocation, Entry, Installation, Project, Rule, Source } from '../core/model';
import { usageLocations } from '../core/plugin-evidence';
import { marketplacePackage, pluginPackageSource } from '../core/plugin-files';
import { hash, inside } from '../core/safety';
import { classifyEntry, foldSearch, technologies } from '../core/taxonomy';
import { githubRepository } from '../core/upstream';
import type { AssetKind, AssetScope, AssetSummary } from './asset-model';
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
  installations?: Pick<Installation, 'projectId' | 'provider' | 'path' | 'scope'>[];
  snapshots?: IndexedAsset[];
  origins?: { id: string; name: string }[];
  family?: string;
  familyName?: string;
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

function entryFamilyNames(entries: AssetIndexInput['entries']) {
  const revisions = new Map(entries.map((entry) => [entry.id, entry]));
  const lineageNames = new Map<string, string>();
  function familyName(entry: Omit<Entry, 'body'>): string {
    if (!entry.derivedFrom) return entry.name;
    let root = entry;
    const seen = new Set<string>();
    while (root.derivedFrom && !lineageNames.has(root.id)) {
      if (seen.has(root.id)) return entry.name;
      seen.add(root.id);
      const parent = revisions.get(root.derivedFrom);
      if (!parent || parent.kind !== entry.kind) break;
      root = parent;
    }
    const name = lineageNames.get(root.id) ?? root.name;
    for (const id of seen) lineageNames.set(id, name);
    return name;
  }
  return familyName;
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
    lockEvidence(input.projects, input.installations, input.entries),
  ))
    for (const install of group.installs) {
      const previous = stateByEntry.get(install.entryId);
      if (!previous || rank[install.state] > rank[previous])
        stateByEntry.set(install.entryId, install.state);
    }
  const familyName = entryFamilyNames(input.entries);
  const sources = new Map(
    input.sources.map((source) => {
      if (source.type === 'github') {
        try {
          const repo = githubRepository(source).toLowerCase();
          return [source.id, { id: `repo:${repo}`, name: repo }] as const;
        } catch {
          /* Keep the recorded source when no repository can be resolved. */
        }
      }
      return [source.id, { id: source.id, name: source.name }] as const;
    }),
  );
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
    const bySnapshot = new Map<string, Installation[]>();
    for (const install of installs) {
      const locations = bySnapshot.get(install.entryId) ?? [];
      locations.push(install);
      bySnapshot.set(install.entryId, locations);
    }

    const snapshots = item.versions.map((version): IndexedAsset => {
      const locations = bySnapshot.get(version.id) ?? [];
      const origins = [
        ...new Set([version.sourceId, ...(version.origins ?? []).map((origin) => origin.sourceId)]),
      ].map((id) => sources.get(id) ?? { id, name: id });
      const packageId = version.plugin?.nativeId.match(/^([\w.-]+)@([\w.-]+)$/);
      if (packageId && version.plugin?.manifest !== 'npm')
        origins.push(marketplacePackage(packageId[2]!, packageId[1]!));
      const name = familyName(version);
      const classification = classifyEntry(version);
      const member: AssetSummary = {
        ...summary,
        id: `snapshot:${version.id}`,
        entryId: version.id,
        digest: version.digest,
        revisionLabel: version.plugin?.version ?? version.upstreamRef,
        archived: Boolean(version.archived),
        flagged: flagged(version),
        custom: version.custom,
        description: version.description,
        updatedAt: version.updatedAt,
        state: stateByEntry.get(version.id),
        versionCount: 1,
        installCount: locations.length,
        installSignature: undefined,
        projectIds: [...new Set(locations.flatMap((install) => install.projectId ?? []))],
        scope: locations.some((install) => install.scope === 'global')
          ? 'global'
          : locations.length
            ? 'project'
            : 'library',
        source: summary.source ?? { ...origins[0]!, type: 'resource' },
        shelves: shelvesFor(classification, version.tags),
        technologies: classification.technologies,
      };
      return {
        summary: member,
        origins,
        family: familyId(version.kind, name),
        familyName: name,
        installations: locations,
        search: foldSearch(
          [
            searchText(member),
            name,
            ...version.tags,
            ...origins.map((origin) => origin.name),
            ...locations.map((install) => install.path),
          ].join(' '),
        ),
      };
    });
    return {
      summary,
      snapshots,
      installations: installs,
      search: [searchText(summary), item.search, foldSearch(paths)].join(' '),
    };
  });
}

function familyId(kind: AssetKind, name: string): string {
  return `family:${hash(JSON.stringify([kind, name]))}`;
}

// Agent formats can use different extensions and singular/plural directories.
// Keep nested namespaces so team/review and personal/review stay distinct.
function documentFamily(location: DocumentLocation, name: string): string {
  const directories: Record<string, RegExp> = {
    agent: /^(?:agents?)$/,
    command: /^(?:commands?|prompts|workflows)$/,
    rule: /^(?:rules|steering)$/,
    hook: /^hooks$/,
    memory: /^(?:memory|agent-memory)$/,
  };
  const localPath = location.pluginRoot
    ? relative(location.pluginRoot, location.sourcePath)
    : location.relativePath;
  const parts = localPath.split('/');
  const marker = parts.findLastIndex((part) => directories[location.kind]?.test(part));
  const qualified =
    marker >= 0
      ? [...parts.slice(marker + 1, -1), name].join('/')
      : localPath.replace(/^\.(?:claude|codex|gemini|opencode|kiro|cursor|agents|grok)\//, '');
  return familyId(
    location.kind,
    location.kind === 'config' ? `${location.provider}/${qualified}` : qualified,
  );
}

function documentName(location: DocumentLocation): string {
  const file = basename(location.relativePath || location.path);
  if (location.kind === 'instruction' || location.kind === 'config') return file;
  return file.replace(/\.(md|mdc|json|jsonc|toml|ya?ml)$/i, '') || file;
}

/** Count the default Library view without classifying content or checking installation files. */
export function libraryOverview(
  input: Pick<AssetIndexInput, 'entries' | 'projects' | 'globalFiles' | 'rules'>,
) {
  const families = new Set<string>();
  const familyName = entryFamilyNames(input.entries);
  let entries = 0;
  for (const entry of input.entries) {
    if (entry.archived) continue;
    entries++;
    families.add(familyId(entry.kind, familyName(entry)));
  }
  for (const rule of input.rules) if (rule.enabled) families.add(familyId('rule', rule.name));
  const seen = new Set<string>();
  const countFile = (location: DocumentLocation) => {
    if (location.kind === 'plugin') return;
    const key = location.canonicalPath || location.path;
    if (seen.has(key)) return;
    seen.add(key);
    if (!location.provider.endsWith('-plugin'))
      families.add(documentFamily(location, documentName(location)));
  };
  for (const project of input.projects) {
    project.documentLocations?.forEach(countFile);
    project.aiFileLocations?.forEach(countFile);
  }
  input.globalFiles.forEach(countFile);
  return { assets: families.size, entries, projects: input.projects.length };
}

function pluginSource(location: DocumentLocation) {
  if (!location.provider.endsWith('-plugin')) return undefined;
  const known = pluginPackageSource(location.pluginRoot ?? location.sourcePath);
  if (known) return known;
  if (location.pluginRoot)
    return {
      id: `package:${hash(location.pluginRoot)}`,
      name: displayPath(location.pluginRoot),
      plugin: basename(location.pluginRoot),
    };
  return undefined;
}

function documentAssets(input: AssetIndexInput): IndexedAsset[] {
  type Place = NonNullable<IndexedAsset['installations']>[number];
  const byPath = new Map<string, { location: DocumentLocation; places: Map<string, Place> }>();
  const remember = (location: DocumentLocation, project?: Project) => {
    if (location.kind === 'plugin') return;
    const key = location.canonicalPath || location.path;
    const current = byPath.get(key) ?? { location, places: new Map<string, Place>() };
    const aliases =
      location.observedAs ??
      (location.aliases ?? []).map((path) => ({
        path,
        provider: location.provider,
        scope: location.scope,
      }));
    for (const evidence of [
      { path: location.sourcePath, provider: location.provider, scope: location.scope },
      ...aliases,
    ]) {
      const projectId =
        project && (evidence.scope !== 'global' || inside(project.path, evidence.path))
          ? project.id
          : null;
      const place: Place = {
        projectId,
        path: evidence.path,
        provider: evidence.provider,
        scope: projectId ? 'project' : 'global',
      };
      current.places.set(JSON.stringify([projectId, place.provider, place.path]), place);
    }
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
  for (const [key, { location, places }] of byPath) {
    const installations = [...places.values()];
    const projectIds = [...new Set(installations.flatMap((place) => place.projectId ?? []))];
    const stacks = projectIds.flatMap((id) => projectsById.get(id)?.stacks ?? []);
    const bundled = location.provider.endsWith('-plugin');
    const origin = pluginSource(location);
    const plugin = origin?.plugin;
    const name = documentName(location);
    const classification = classify(`${name} ${location.relativePath}`, stacks);
    const scope: AssetScope = installations.some((place) => !place.projectId)
      ? 'global'
      : 'project';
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
      installCount: installations.length,
      versionCount: 1,
      documentId: location.id,
      custom: true,
      archived: false,
      flagged: false,
      bundled,
    };
    result.push({
      summary,
      search: foldSearch(
        [
          searchText(summary),
          owner,
          location.relativePath,
          origin?.name,
          ...installations.flatMap((place) => [
            place.path,
            place.provider,
            place.projectId && projectsById.get(place.projectId)?.name,
          ]),
        ].join(' '),
      ),
      location,
      installations,
      family: documentFamily(location, name),
      origins: origin ? [origin] : undefined,
    });
  }
  return result;
}

function ruleAssets(input: AssetIndexInput): IndexedAsset[] {
  return input.rules.map((rule) => {
    const classification = classify(`${rule.name} ${rule.scope}`, []);
    const summary: AssetSummary = {
      id: `rule:${rule.id}`,
      digest: hash(rule.content),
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
    return { summary, family: familyId(summary.kind, rule.name), search: searchText(summary) };
  });
}

export function buildAssetIndex(input: AssetIndexInput): IndexedAsset[] {
  return [...entryAssets(input), ...ruleAssets(input), ...documentAssets(input)].sort(
    (left, right) =>
      left.summary.name.localeCompare(right.summary.name) ||
      left.summary.id.localeCompare(right.summary.id),
  );
}
