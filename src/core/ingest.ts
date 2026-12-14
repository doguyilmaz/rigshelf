import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { inferTags, readText } from './detect';
import { skillFolderSkips } from './inventory-paths';
import { readLocalBytes } from './local-files';
import {
  type Entry,
  type Finding,
  MAX_BUNDLE_BYTES,
  MAX_FILES,
  MAX_TEXT_BYTES,
  type PackedFile,
  type Source,
} from './model';
import { pluginPackageSource } from './plugin-files';
import { hash, inside, now, safeRelative, scanText, slug } from './safety';
import type { Store } from './store';

/** Name and description from frontmatter that is not valid YAML, read line by line as agents do. */
export function recoverFrontmatter(yaml: string): Record<string, string> {
  return Object.fromEntries(
    yaml.split('\n').flatMap((line) => {
      const field = line.match(/^(name|description):\s*(.+)$/);
      return field ? [[field[1], field[2].trim().replace(/^["']|["']$/g, '')]] : [];
    }),
  );
}

export function skillMetadata(body: string): {
  name: string;
  description: string;
  findings: Finding[];
} {
  const match = body.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  let parsed: unknown = {};
  const parseFindings: Finding[] = [];
  try {
    parsed = match ? parseYaml(match[1], { maxAliasCount: 10 }) : {};
  } catch {
    parsed = recoverFrontmatter(match?.[1] || '');
    parseFindings.push({
      code: 'invalid-yaml',
      level: 'review',
      message:
        'Invalid YAML frontmatter. Metadata was recovered; fix a custom copy before installation.',
    });
  }
  const metadata = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const name = typeof metadata.name === 'string' ? metadata.name : '';
  const description = typeof metadata.description === 'string' ? metadata.description : '';
  const findings = [...scanText(body), ...parseFindings];
  if (!name || !description)
    findings.push({
      code: 'metadata',
      level: 'review',
      message: 'Missing skill name or description.',
    });
  if (name && slug(name) !== name)
    findings.push({
      code: 'nonstandard-name',
      level: 'info',
      message: 'Name will be normalized for portable folder paths.',
    });
  if (description.length > 1024)
    findings.push({
      code: 'description-length',
      level: 'info',
      message: 'Description exceeds the portable 1024-character limit.',
    });
  if (name.length > 200 || description.length > 2000)
    findings.push({
      code: 'catalog-metadata-length',
      level: 'review',
      message:
        'Catalog metadata was shortened. The complete original content remains in the immutable snapshot.',
    });
  return { name: name.slice(0, 200), description: description.slice(0, 2000), findings };
}

export function sensitiveResource(path: string): boolean {
  const name = basename(path).toLowerCase();
  return (
    (/^\.env(?:\.|$)/.test(name) && !/\.(?:example|sample|template)$/.test(name)) ||
    /^(?:id_rsa|id_ed25519|auth\.json|credentials\.json|tokens\.json)$/.test(name) ||
    /\.(?:key|p12|pfx)$/.test(name)
  );
}

export async function packDirectory(
  directory: string,
): Promise<{ files: PackedFile[]; findings: Finding[] }> {
  const files: PackedFile[] = [];
  const findings: Finding[] = [];
  const root = await realpath(directory);
  let total = 0;
  async function visit(current: string, depth: number): Promise<void> {
    if (depth > 12) throw new Error('Skill directory exceeds depth limit');
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (skillFolderSkips.has(entry.name)) continue;
      const path = join(current, entry.name);
      const filePath = safeRelative(relative(root, path).split('\\').join('/'));
      if (sensitiveResource(filePath)) {
        findings.push({
          code: 'sensitive-resource',
          level: 'review',
          message:
            'Sensitive-looking resource excluded from the snapshot. Supply credentials separately.',
          file: filePath,
        });
        continue;
      }
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) {
        findings.push({
          code: 'symlink',
          level: 'review',
          message: 'Symlink resource excluded from portable snapshot.',
          file: filePath,
        });
        continue;
      }
      if (stat.isDirectory()) {
        await visit(path, depth + 1);
        continue;
      }
      if (!stat.isFile()) continue;
      if (stat.nlink !== 1) {
        findings.push({
          code: 'linked-resource',
          level: 'review',
          message: 'Hard-linked resource excluded from the portable snapshot.',
          file: filePath,
        });
        continue;
      }
      total += stat.size;
      if (files.length >= MAX_FILES || total > MAX_BUNDLE_BYTES)
        throw new Error('Skill exceeds bounded snapshot size');
      const bytes = await readLocalBytes(path, MAX_BUNDLE_BYTES - (total - stat.size));
      findings.push(
        ...scanText(new TextDecoder().decode(bytes), filePath).filter(
          (finding) => finding.level === 'block',
        ),
      );
      if (
        stat.size <= MAX_TEXT_BYTES &&
        /\.(md|txt|ts|js|mjs|py|sh|json|yaml|yml|toml)$/i.test(path)
      )
        findings.push(...scanText(new TextDecoder().decode(bytes), filePath));
      files.push({
        path: filePath,
        content: Buffer.from(bytes).toString('base64'),
        executable: Boolean(stat.mode & 0o111),
      });
    }
  }
  await visit(root, 0);
  return { files, findings };
}

export function snapshotDigest(files: PackedFile[]): string {
  return hash(
    JSON.stringify(
      [...files]
        .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
        .map((file) => [file.path, file.content, file.executable]),
    ),
  );
}

interface SkillImportOptions {
  custom?: boolean;
  observedOnly?: boolean;
  fetchedAt?: string;
  upstreamPath?: string;
  upstreamRef?: string;
  findings?: Finding[];
}

export const lockSourceNote =
  'Origin from local skills lockfile; not independently publisher-verified.';

export function saveSkill(
  store: Store,
  body: string,
  files: PackedFile[],
  source: Source,
  extra: SkillImportOptions = {},
): Entry {
  // Merge authored metadata and provenance in the same transaction as the snapshot write.
  return store.transaction(() => persistSkill(store, body, files, source, extra));
}

function persistSkill(
  store: Store,
  body: string,
  files: PackedFile[],
  source: Source,
  extra: SkillImportOptions,
): Entry {
  if (Buffer.byteLength(body, 'utf8') > MAX_TEXT_BYTES)
    throw new Error('SKILL.md exceeds the 512 KiB instruction limit.');
  const metadata = skillMetadata(body);
  const digest = snapshotDigest(files);
  const id = `${extra.custom ? 'custom' : 'skill'}-${slug(metadata.name || 'unnamed')}-${digest.slice(0, 20)}`;
  const existing = store.entry(id);
  const sourceId =
    existing?.sourceId && store.get<Source>('source', existing.sourceId)?.type !== 'local'
      ? existing.sourceId
      : source.id;
  const origins = [
    ...(existing?.origins ??
      (existing
        ? [
            {
              sourceId: existing.sourceId,
              url: store.get<Source>('source', existing.sourceId)?.url,
              path: existing.upstreamPath,
              ref: existing.upstreamRef,
              observedOnly: existing.observedOnly,
            },
          ]
        : [])),
  ];
  const incoming = {
    sourceId: source.id,
    url: source.url,
    path: extra.upstreamPath,
    ref: extra.upstreamRef,
    observedOnly: Boolean(extra.observedOnly),
    fetchedAt: extra.fetchedAt,
  };
  const prior = origins.find(
    (origin) =>
      origin.sourceId === incoming.sourceId &&
      origin.url === incoming.url &&
      origin.path === incoming.path &&
      origin.ref === incoming.ref,
  );
  if (!prior) origins.push(incoming);
  else if (!extra.observedOnly) {
    prior.observedOnly = false;
    if (incoming.fetchedAt) prior.fetchedAt = incoming.fetchedAt;
  }
  if (origins.length > 1000)
    throw new Error(
      'Snapshot provenance reached its 1,000-receipt limit. Reconcile its source history before importing another receipt.',
    );
  const primaryOrigins = origins.filter((origin) => origin.sourceId === sourceId);
  const primaryOrigin =
    !extra.observedOnly && sourceId === source.id
      ? incoming
      : (primaryOrigins
          .filter((origin) => !origin.observedOnly)
          .sort((a, b) => (a.fetchedAt ?? '').localeCompare(b.fetchedAt ?? ''))
          .at(-1) ?? primaryOrigins.at(-1));
  const entry: Entry = {
    id,
    name: metadata.name || 'Unnamed skill',
    description: metadata.description,
    kind: 'skill',
    tags: existing?.tags || inferTags(metadata.name, source.name),
    sourceId,
    origins,
    digest,
    custom: extra.custom ?? existing?.custom ?? false,
    body,
    updatedAt: existing?.updatedAt || now(),
    observedOnly:
      (extra.observedOnly &&
        (!existing ||
          existing.observedOnly ||
          store.get<Source>('source', existing.sourceId)?.type === 'local')) ||
      undefined,
    archived: existing?.archived,
    findings: [
      ...new Map(
        [...metadata.findings, ...(extra.findings || [])].map((finding) => [
          `${finding.file}:${finding.code}`,
          finding,
        ]),
      ).values(),
    ],
    upstreamPath: primaryOrigin?.path,
    upstreamRef: primaryOrigin?.ref,
  };
  const existingSource = store.get<Source>('source', source.id);
  store.put('source', existingSource ? { ...source, ...existingSource } : source);
  store.saveEntry(entry, files);
  return entry;
}

async function originFor(
  directory: string,
  name: string,
  home: string,
  allowedRoots?: string[],
): Promise<{ source: Source; upstreamPath?: string; upstreamRef?: string }> {
  let ancestor = dirname(directory);
  const homeParent = dirname(resolve(home));
  const canonicalBounds = allowedRoots
    ? (
        await Promise.all(allowedRoots.map((root) => realpath(root).catch(() => resolve(root))))
      ).filter(Boolean)
    : undefined;
  for (let step = 0; step < 5; step++) {
    const canonicalAncestor = await realpath(ancestor).catch(() => undefined);
    if (
      canonicalBounds &&
      (!canonicalAncestor || !canonicalBounds.some((bound) => inside(bound, canonicalAncestor)))
    )
      break;
    for (const lockName of ['skills-lock.json', '.skill-lock.json']) {
      const lockPath = join(ancestor, lockName);
      const info = await lstat(lockPath).catch(() => undefined);
      if (!info?.isFile() || info.isSymbolicLink() || info.nlink !== 1) continue;
      const text = await readText(lockPath).catch(() => undefined);
      if (!text) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const lock = parsed as {
        skills?: Record<
          string,
          {
            source?: string;
            sourceUrl?: string;
            skillPath?: string;
            ref?: string;
            sourceType?: string;
          }
        >;
      };
      if (!lock.skills || typeof lock.skills !== 'object' || Array.isArray(lock.skills)) continue;
      const folder = basename(directory);
      const rawRecord = Object.hasOwn(lock.skills, folder)
        ? lock.skills[folder]
        : Object.hasOwn(lock.skills, name)
          ? lock.skills[name]
          : undefined;
      if (!rawRecord || typeof rawRecord !== 'object' || Array.isArray(rawRecord)) continue;
      if (typeof rawRecord.source === 'string' && /^[\w.-]+\/[\w.-]+$/.test(rawRecord.source)) {
        const url = `https://github.com/${rawRecord.source}`;
        return {
          source: {
            id: `github-${hash(url.toLowerCase()).slice(0, 20)}`,
            name: rawRecord.source,
            url,
            type: 'github',
            recipe: `bunx skills add ${rawRecord.source}`,
            status: 'unchecked',
            notes: lockSourceNote,
          },
          upstreamPath:
            typeof rawRecord.skillPath === 'string'
              ? rawRecord.skillPath.replace(/(?:^|\/)SKILL\.md$/, '')
              : undefined,
          upstreamRef: typeof rawRecord.ref === 'string' ? rawRecord.ref : undefined,
        };
      }
    }
    const next = dirname(ancestor);
    if (next === ancestor || next === homeParent) break;
    ancestor = next;
  }
  // Plugin caches retain publisher/repository hints, but a path is not verification.
  const packageSource = pluginPackageSource(directory);
  return {
    source: {
      id: packageSource?.id ?? 'local-imports',
      name: packageSource?.name ?? 'Local imports',
      url: '',
      type: 'local',
      recipe: '',
      status: 'unchecked',
      notes: packageSource
        ? 'Imported directly from a local Plugin package.'
        : 'Direct file discovery. Origin not established.',
    },
  };
}

export async function importSkillDirectory(
  store: Store,
  directory: string,
  home: string,
  allowedRoots?: string[],
): Promise<Entry> {
  let targetDirectory = directory;
  if (allowedRoots) {
    const canonicalDir = await realpath(directory);
    const canonicalBounds = (
      await Promise.all(allowedRoots.map((root) => realpath(root).catch(() => undefined)))
    ).filter((bound): bound is string => Boolean(bound));
    if (!canonicalBounds.some((bound) => inside(bound, canonicalDir)))
      throw new Error('Skill directory escaped allowed roots.');
    targetDirectory = canonicalDir;
  }
  const leaf = await lstat(join(targetDirectory, 'SKILL.md'));
  if (!leaf.isFile() || leaf.isSymbolicLink() || leaf.nlink !== 1)
    throw new Error('SKILL.md must be a regular file without symbolic or hard links.');
  const packed = await packDirectory(targetDirectory);
  const skillFile = packed.files.find((file) => file.path === 'SKILL.md');
  if (!skillFile || Buffer.byteLength(skillFile.content, 'base64') > MAX_TEXT_BYTES)
    throw new Error('SKILL.md is missing or exceeds the 512 KiB instruction limit.');
  const body = Buffer.from(skillFile.content, 'base64').toString('utf8');
  if (!body) throw new Error('SKILL.md is empty.');
  const metadata = skillMetadata(body);
  const origin = await originFor(directory, metadata.name, home, allowedRoots);
  return saveSkill(store, body, packed.files, origin.source, {
    observedOnly: true,
    upstreamPath: origin.upstreamPath,
    upstreamRef: origin.upstreamRef,
    findings: packed.findings,
  });
}

export function createCustomSkill(
  store: Store,
  input: { name: string; description: string; body: string; tags: string[] },
): Entry {
  const name = slug(input.name);
  const body = `---\nname: ${name}\ndescription: ${JSON.stringify(input.description)}\n---\n\n${input.body}\n`;
  const source: Source = {
    id: 'custom',
    name: 'Custom skills',
    url: '',
    type: 'local',
    recipe: '',
    status: 'unchecked',
    notes: 'Authored locally.',
  };
  const entry = saveSkill(
    store,
    body,
    [{ path: 'SKILL.md', content: Buffer.from(body).toString('base64'), executable: false }],
    source,
    { custom: true },
  );
  entry.tags = input.tags;
  store.saveEntry(entry);
  store.event('skill.created', `Created ${entry.name}`);
  return entry;
}
