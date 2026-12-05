import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { Types } from 'effect';
import { lockSourceNote } from '../core/ingest';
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
  versions: (Pick<Metadata, 'id' | 'digest' | 'updatedAt' | 'upstreamRef'> & {
    fetchedAt?: string;
  })[];
  digests: Set<string>;
}

/**
 * Labels each installed Skill/MCP against its own upstream family (one source, one name).
 * A project lock identifies its source even when two publishers shipped identical bytes.
 * A unique same-name source can be offered for manual comparison without granting an update.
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
  const originIds = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.kind !== 'skill' && entry.kind !== 'mcp') continue;
    const origins = entry.origins?.length
      ? entry.origins
      : [{ sourceId: entry.sourceId, ref: entry.upstreamRef }];
    const hints = [
      ...new Set([entry.sourceId, ...origins.map((origin) => origin.sourceId)]),
    ].filter((id) => upstreamTypes.has(sourceById.get(id)?.type ?? 'local'));
    originIds.set(entry.id, hints);
    if (entry.archived || entry.observedOnly) continue;
    for (const id of hints) {
      const source = sourceById.get(id)!;
      const fetched = origins.filter(
        (origin) =>
          origin.sourceId === id &&
          (origin.observedOnly === false ||
            (origin.observedOnly === undefined && source.notes !== lockSourceNote)),
      );
      if (!fetched.length) continue;
      const recent = fetched
        .toSorted((a, b) => (a.fetchedAt ?? '').localeCompare(b.fetchedAt ?? ''))
        .at(-1)!;
      const ref =
        source.latestRef && fetched.some((origin) => origin.ref === source.latestRef)
          ? source.latestRef
          : recent.ref;
      const key = `${entry.kind}:${id}:${entry.name}`;
      let family = families.get(key);
      if (!family) {
        family = { key, source, versions: [], digests: new Set() };
        families.set(key, family);
        const nameKey = `${entry.kind}:${entry.name}`;
        byName.set(nameKey, [...(byName.get(nameKey) ?? []), family]);
      }
      family.versions.push({
        id: entry.id,
        digest: entry.digest,
        updatedAt: entry.updatedAt,
        upstreamRef: ref,
        fetchedAt: recent.fetchedAt,
      });
      family.digests.add(entry.digest);
    }
  }
  for (const { versions, source } of families.values())
    versions.sort(
      (a, b) =>
        (source.latestRef
          ? Number(b.upstreamRef === source.latestRef) - Number(a.upstreamRef === source.latestRef)
          : 0) ||
        time(b.fetchedAt ?? b.updatedAt) - time(a.fetchedAt ?? a.updatedAt) ||
        a.id.localeCompare(b.id),
    );

  const familyFor = (installation: Installation, entry: Metadata): Family | undefined => {
    const named = byName.get(`${entry.kind}:${entry.name}`) ?? [];
    const lockRepo = lockRepos.get(installation.path);
    if (lockRepo) {
      const locked = named.filter((family) => repoOf(family.source.url) === lockRepo);
      return locked.length === 1 ? locked[0] : undefined;
    }
    const hints = originIds.get(entry.id) ?? [];
    if (hints.length)
      return hints.length === 1
        ? families.get(`${entry.kind}:${hints[0]}:${entry.name}`)
        : undefined;
    const matching = named.filter((family) => family.digests.has(entry.digest));
    if (matching.length === 1) return matching[0];
    return undefined;
  };

  const groups = new Map<string, Types.DeepMutable<UpdateGroup>>();
  for (const installation of installations) {
    // Plugin caches belong to the agent's own plugin manager; Rigshelf never rewrites them.
    if (installation.storage === 'plugin-cache' || installation.plugin) continue;
    if (/\/(?:builtin|bundled)\//.test(installation.path)) continue;
    const entry = entryById.get(installation.entryId);
    if (!entry || (entry.kind !== 'skill' && entry.kind !== 'mcp')) continue;
    const confirmed = familyFor(installation, entry);
    const namesakes = byName.get(`${entry.kind}:${entry.name}`);
    const family =
      confirmed ??
      (!originIds.get(entry.id)?.length &&
      !lockRepos.has(installation.path) &&
      namesakes?.length === 1
        ? namesakes[0]
        : undefined);
    const latest = family?.versions[0];
    const key = family?.key ?? `${entry.kind}::${entry.name}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        kind: entry.kind,
        name: entry.name,
        latestId: latest?.id ?? '',
        latestRevision: latest?.upstreamRef || latest?.digest,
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
      !confirmed || !family || !latest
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
      digest: entry.digest,
      revision: confirmed?.versions.find((version) => version.id === entry.id)?.upstreamRef,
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
  if (group.latestId && states.has('unknown')) return 'unknown';
  if (states.has('current')) return 'current';
  return 'unknown';
}

const MAX_LOCK_BYTES = 1024 * 1024;

/** `skills-lock.json` or `.skill-lock.json` in a project names the repository each installed Skill came from. */
export function lockEvidence(
  projects: Project[],
  installations: Installation[],
  entries: Metadata[] = [],
): Map<string, string> {
  const entryMeta = new Map(entries.map((entry) => [entry.id, entry]));
  const byProject = new Map<string, Installation[]>();
  for (const installation of installations) {
    if (
      !installation.projectId ||
      installation.plugin ||
      installation.storage === 'plugin-cache' ||
      installation.path.includes('#')
    )
      continue;
    const meta = entryMeta.get(installation.entryId);
    if (meta && meta.kind !== 'skill') continue;
    const group = byProject.get(installation.projectId) ?? [];
    group.push(installation);
    byProject.set(installation.projectId, group);
  }
  const repos = new Map<string, string>();
  for (const project of projects) {
    const copies = byProject.get(project.id);
    if (!copies) continue;
    const foldersByName = new Map<string, Set<string>>();
    for (const copy of copies) {
      const skillName = entryMeta.get(copy.entryId)?.name;
      const folderName = copy.path.split('/').at(-1);
      if (!skillName || !folderName) continue;
      const folders = foldersByName.get(skillName) ?? new Set<string>();
      folders.add(folderName);
      foldersByName.set(skillName, folders);
    }
    for (const lockName of ['skills-lock.json', '.skill-lock.json']) {
      let fd: number | undefined;
      try {
        fd = openSync(
          join(project.path, lockName),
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
        const parsed = JSON.parse(bytes.toString('utf8', 0, length));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        const skills = parsed.skills;
        if (!skills || typeof skills !== 'object' || Array.isArray(skills)) continue;
        for (const copy of copies) {
          if (repos.has(copy.path)) continue;
          const folderName = copy.path.split('/').at(-1);
          const skillName = entryMeta.get(copy.entryId)?.name;
          const unambiguousName =
            skillName && (foldersByName.get(skillName)?.size ?? 0) <= 1 ? skillName : undefined;
          const record =
            (folderName && Object.hasOwn(skills, folderName) ? skills[folderName] : undefined) ??
            (unambiguousName && Object.hasOwn(skills, unambiguousName)
              ? skills[unambiguousName]
              : undefined);
          if (
            record &&
            typeof record === 'object' &&
            !Array.isArray(record) &&
            typeof record.source === 'string'
          )
            repos.set(copy.path, record.source.toLowerCase());
        }
      } catch {
        // Missing or unreadable locks supply no upstream evidence.
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    }
  }
  return repos;
}
