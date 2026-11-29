import type { Entry, Installation, Source } from '../core/model';
import type { InstallState } from './asset-model';

type Metadata = Omit<Entry, 'body'>;

export interface InstallStatus {
  path: string;
  projectId: string | null;
  provider: string;
  scope: Installation['scope'];
  entryId: string;
  state: InstallState;
}

export interface UpdateGroup {
  key: string;
  kind: Metadata['kind'];
  name: string;
  latestId: string;
  latestUpdatedAt: string;
  source?: { id: string; name: string; url: string };
  installs: InstallStatus[];
}

/** Sources that publish revisions; local folders only mirror what is installed. */
const upstreamTypes = new Set<Source['type']>(['github', 'listing', 'plugin']);

const time = (value: string) => Date.parse(value) || 0;

/**
 * Groups every Skill/MCP by kind and name, picks the newest upstream revision as "latest", then
 * labels each installation: identical bytes are current, bytes matching an older upstream
 * revision need an update, anything else was edited locally (or came from an unknown revision).
 */
export function updateGroups(
  entries: Metadata[],
  sources: Source[],
  installations: Installation[],
): UpdateGroup[] {
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const byName = new Map<string, Metadata[]>();
  for (const entry of entries) {
    if (entry.kind !== 'skill' && entry.kind !== 'mcp') continue;
    const key = `${entry.kind}:${entry.name}`;
    const list = byName.get(key) ?? [];
    list.push(entry);
    byName.set(key, list);
  }
  const installsByName = new Map<string, Installation[]>();
  for (const installation of installations) {
    const entry = entryById.get(installation.entryId);
    if (!entry || (entry.kind !== 'skill' && entry.kind !== 'mcp')) continue;
    const key = `${entry.kind}:${entry.name}`;
    const list = installsByName.get(key) ?? [];
    list.push(installation);
    installsByName.set(key, list);
  }
  const groups: UpdateGroup[] = [];
  for (const [key, versions] of byName) {
    const installs = installsByName.get(key);
    if (!installs?.length) continue;
    const upstream = versions
      .filter((entry) => upstreamTypes.has(sourceById.get(entry.sourceId)?.type ?? 'local'))
      .filter((entry) => !entry.archived)
      .sort((left, right) => time(right.updatedAt) - time(left.updatedAt));
    const latest = upstream[0];
    const known = new Set(upstream.map((entry) => entry.digest));
    const source = latest ? sourceById.get(latest.sourceId) : undefined;
    groups.push({
      key,
      kind: versions[0].kind,
      name: versions[0].name,
      latestId: latest?.id ?? '',
      latestUpdatedAt: latest?.updatedAt ?? '',
      source: source && { id: source.id, name: source.name, url: source.url },
      installs: installs.map((installation) => {
        const digest = entryById.get(installation.entryId)?.digest;
        const state: InstallState = !latest
          ? 'unknown'
          : digest === latest.digest
            ? 'current'
            : digest && known.has(digest)
              ? 'update'
              : 'edited';
        return {
          path: installation.path,
          projectId: installation.projectId,
          provider: installation.provider,
          scope: installation.scope,
          entryId: installation.entryId,
          state,
        };
      }),
    });
  }
  return groups.sort((left, right) => left.name.localeCompare(right.name));
}

/** The most actionable state across installations: update, then edited, then current. */
export function groupState(group: UpdateGroup): InstallState {
  const states = new Set(group.installs.map((install) => install.state));
  if (states.has('update')) return 'update';
  if (states.has('edited')) return 'edited';
  if (states.has('current')) return 'current';
  return 'unknown';
}
