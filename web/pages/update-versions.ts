import type { InstallStatus, UpdateList } from '../../src/api/schemas';
import type { ProjectSummary } from '../../src/core/workbench-state';
import { clientLabel } from '../client-label';
import { t } from '../i18n';

export type SourceGroup = UpdateList['groups'][number];
export interface VersionFolder {
  path: string;
  state: InstallStatus['state'] | 'conflict';
  locations: InstallStatus[];
}
/** Copies that share one installed version and one outcome. */
export interface InstalledVersion {
  state: VersionFolder['state'];
  digest: string;
  revision?: string;
  folders: VersionFolder[];
}
export interface SourceVersions {
  group: SourceGroup;
  versions: InstalledVersion[];
}
export interface AssetUpdates {
  key: string;
  name: string;
  kind: SourceGroup['kind'];
  sources: SourceVersions[];
}

const priority = { update: 0, edited: 1, unknown: 2, conflict: 3, current: 4 };

function installedVersions(group: SourceGroup): InstalledVersion[] {
  const versions = new Map<string, InstalledVersion>();
  const folders = new Map<string, VersionFolder>();
  for (const install of group.installs) {
    const state = install.conflicting ? 'conflict' : install.state;
    const versionKey = JSON.stringify([state, install.digest]);
    let version = versions.get(versionKey);
    if (!version) {
      version = { state, digest: install.digest, revision: install.revision, folders: [] };
      versions.set(versionKey, version);
    }
    const path = install.folder ?? install.path;
    const folderKey = JSON.stringify([versionKey, path]);
    let folder = folders.get(folderKey);
    if (!folder) {
      folder = { path, state, locations: [] };
      folders.set(folderKey, folder);
      version.folders.push(folder);
    }
    folder.locations.push(install);
  }
  for (const version of versions.values())
    version.folders.sort((a, b) => a.path.localeCompare(b.path));
  return [...versions.values()].sort(
    (a, b) => priority[a.state] - priority[b.state] || a.digest.localeCompare(b.digest),
  );
}

export function groupUpdates(
  groups: UpdateList['groups'],
  client?: string,
  project?: string,
): AssetUpdates[] {
  const assets = new Map<string, AssetUpdates>();
  for (const item of groups) {
    let group = item;
    if (client) {
      const matched = new Set(
        item.installs
          .filter(
            (install) => install.provider === client && (!project || install.projectId === project),
          )
          .map((install) => install.folder ?? install.path),
      );
      const installs = item.installs.filter((install) =>
        matched.has(install.folder ?? install.path),
      );
      if (!installs.some((install) => install.state !== 'current')) continue;
      group = { ...item, installs };
    }
    const key = JSON.stringify([group.kind, group.name]);
    const asset: AssetUpdates = assets.get(key) ?? {
      key,
      name: group.name,
      kind: group.kind,
      sources: [],
    };
    asset.sources.push({ group, versions: installedVersions(group) });
    assets.set(key, asset);
  }
  const actionable = (asset: AssetUpdates) =>
    asset.kind === 'skill' &&
    asset.sources.some((source) => source.versions[0]?.state === 'update');
  return [...assets.values()].sort(
    (a, b) => Number(actionable(b)) - Number(actionable(a)) || a.name.localeCompare(b.name),
  );
}

export interface SourceUpdates {
  key: string;
  name?: string;
  savedAt?: string;
  assets: AssetUpdates[];
}

/** Assets that update from one source together; the rest stay on their own under an empty key. */
export function groupBySource(assets: readonly AssetUpdates[]): SourceUpdates[] {
  const groups = new Map<string, SourceUpdates>();
  for (const asset of assets) {
    const group = asset.sources.length === 1 ? asset.sources[0]!.group : undefined;
    const key = group?.source?.id ?? '';
    const bucket = groups.get(key) ?? { key, name: group?.source?.name, assets: [] };
    bucket.assets.push(asset);
    if (group && (!bucket.savedAt || group.latestUpdatedAt > bucket.savedAt))
      bucket.savedAt = group.latestUpdatedAt;
    groups.set(key, bucket);
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(!a.key) - Number(!b.key) ||
      b.assets.length - a.assets.length ||
      (a.name ?? '').localeCompare(b.name ?? ''),
  );
}

export function eligibleFolders(sources: SourceVersions[], project?: string) {
  const folders = new Set<string>();
  const paths = new Set<string>();
  for (const { group, versions } of sources) {
    if (group.kind !== 'skill') continue;
    for (const version of versions) {
      for (const folder of version.folders) {
        if (folder.state !== 'update') continue;
        for (const location of folder.locations) {
          if (project && project !== location.projectId) continue;
          folders.add(folder.path);
          paths.add(location.path);
        }
      }
    }
  }
  return { count: folders.size, paths: [...paths] };
}

export function locationScope(location: InstallStatus, projects: ProjectSummary[]) {
  if (location.scope === 'global') return t('Global');
  return projects.find((project) => project.id === location.projectId)?.name ?? t('Project');
}

export function clientList(locations: readonly InstallStatus[]) {
  return [...new Set(locations.map((location) => clientLabel(location.provider)))]
    .sort((a, b) => a.localeCompare(b))
    .join(', ');
}

/** A content or commit hash, which says nothing to a reader; tags like v1.2.0 do. */
export function isHash(ref: string) {
  return /^[\da-f]{7,}$/i.test(ref);
}

export function shortRevision(ref: string) {
  return isHash(ref) ? ref.slice(0, 8) : ref;
}

export interface UpdateSelection {
  source: SourceGroup;
  version: InstalledVersion;
}
