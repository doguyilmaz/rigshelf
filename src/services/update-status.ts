import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { Types } from 'effect';
import type { Entry, Installation, Project, Source } from '../core/model';
import type { InstallState } from './asset-model';

type Metadata = Omit<Entry, 'body'>;

export type { InstallStatus, UpdateGroup } from '../api/schemas';

import type { UpdateGroup } from '../api/schemas';

/** Sources that publish revisions; local folders only mirror what is installed. */
const upstreamTypes = new Set<Source['type']>(['github', 'listing', 'plugin']);

const time = (value: string) => Date.parse(value) || 0;
const repoOf = (url: string) =>
  url
    .toLowerCase()
    .match(/github\.com\/([^/]+\/[^/#?]+)/)?.[1]
    ?.replace(/\.git$/, '');

interface Family {
  key: string;
  source: Source;
  versions: Metadata[];
  digests: Set<string>;
}

/**
 * Labels each installed Skill/MCP against its own upstream family (one source, one name).
 * The family comes from the installed entry's source, then `skills-lock.json` evidence, then an
 * exact digest match. When none of those decide between several sources, the copy stays
 * "unknown" instead of being tied to another author's Skill of the same name.
 */
export function updateGroups(
  entries: Metadata[],
  sources: Source[],
  installations: Installation[],
  lockRepos: Map<string, string> = new Map(),
): UpdateGroup[] {
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const families = new Map<string, Family>();
  const byName = new Map<string, Family[]>();
  for (const entry of entries) {
    if ((entry.kind !== 'skill' && entry.kind !== 'mcp') || entry.archived) continue;
    const source = sourceById.get(entry.sourceId);
    if (!source || !upstreamTypes.has(source.type)) continue;
    const key = `${entry.kind}:${source.id}:${entry.name}`;
    let family = families.get(key);
    if (!family) {
      family = { key, source, versions: [], digests: new Set() };
      families.set(key, family);
      const nameKey = `${entry.kind}:${entry.name}`;
      byName.set(nameKey, [...(byName.get(nameKey) ?? []), family]);
    }
    family.versions.push(entry);
    family.digests.add(entry.digest);
  }
  for (const family of families.values())
    family.versions.sort((left, right) => time(right.updatedAt) - time(left.updatedAt));

  const familyFor = (installation: Installation, entry: Metadata): Family | undefined => {
    const own = families.get(`${entry.kind}:${entry.sourceId}:${entry.name}`);
    if (own) return own;
    const named = byName.get(`${entry.kind}:${entry.name}`) ?? [];
    const lockRepo = lockRepos.get(installation.path);
    if (lockRepo) {
      const locked = named.filter((family) => repoOf(family.source.url) === lockRepo);
      if (locked.length === 1) return locked[0];
    }
    const matching = named.filter((family) => family.digests.has(entry.digest));
    if (matching.length === 1) return matching[0];
    if (matching.length === 0 && named.length === 1) return named[0];
    return undefined;
  };

  const groups = new Map<string, Types.DeepMutable<UpdateGroup>>();
  for (const installation of installations) {
    // Plugin caches belong to the agent's own plugin manager; Rigshelf never rewrites them.
    if (installation.storage === 'plugin-cache' || installation.plugin) continue;
    if (/\/(?:builtin|bundled)\//.test(installation.path)) continue;
    const entry = entryById.get(installation.entryId);
    if (!entry || (entry.kind !== 'skill' && entry.kind !== 'mcp')) continue;
    const family = familyFor(installation, entry);
    const latest = family?.versions[0];
    const key = family?.key ?? `${entry.kind}::${entry.name}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        kind: entry.kind,
        name: entry.name,
        latestId: latest?.id ?? '',
        latestUpdatedAt: latest?.updatedAt ?? '',
        source: family && {
          id: family.source.id,
          name: family.source.name,
          url: family.source.url,
        },
        installs: [],
      };
      groups.set(key, group);
    }
    const state: InstallState =
      !family || !latest
        ? 'unknown'
        : entry.digest === latest.digest
          ? 'current'
          : family.digests.has(entry.digest)
            ? 'update'
            : 'edited';
    group.installs.push({
      path: installation.path,
      projectId: installation.projectId,
      provider: installation.provider,
      scope: installation.scope,
      entryId: installation.entryId,
      state,
    });
  }
  return [...groups.values()].sort(
    (left, right) => left.name.localeCompare(right.name) || left.key.localeCompare(right.key),
  );
}

/** The most actionable state across installations: update, then edited, then current. */
export function groupState(group: UpdateGroup): InstallState {
  const states = new Set(group.installs.map((install) => install.state));
  if (states.has('update')) return 'update';
  if (states.has('edited')) return 'edited';
  if (states.has('current')) return 'current';
  return 'unknown';
}

const MAX_LOCK_BYTES = 1024 * 1024;

/** `skills-lock.json` in a project names the repository each installed Skill came from. */
export function lockEvidence(
  projects: Project[],
  installations: Installation[],
): Map<string, string> {
  const byProject = new Map<string, Installation[]>();
  for (const installation of installations) {
    if (!installation.projectId || installation.plugin || installation.storage === 'plugin-cache')
      continue;
    const group = byProject.get(installation.projectId) ?? [];
    group.push(installation);
    byProject.set(installation.projectId, group);
  }
  const repos = new Map<string, string>();
  for (const project of projects) {
    const copies = byProject.get(project.id);
    if (!copies) continue;
    let fd: number | undefined;
    try {
      fd = openSync(
        join(project.path, 'skills-lock.json'),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.size > MAX_LOCK_BYTES) continue;
      const bytes = Buffer.alloc(info.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, null);
        if (!count) break;
        length += count;
      }
      if (length !== info.size) continue;
      const skills = JSON.parse(bytes.toString('utf8', 0, length))?.skills;
      if (!skills || typeof skills !== 'object' || Array.isArray(skills)) continue;
      for (const copy of copies) {
        const name = copy.path.split('/').at(-1);
        if (!name || !Object.hasOwn(skills, name)) continue;
        const source = skills[name]?.source;
        if (typeof source === 'string') repos.set(copy.path, source.toLowerCase());
      }
    } catch {
      // Missing or unreadable locks supply no upstream evidence.
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  return repos;
}
