import { homedir } from 'node:os';
import { z } from 'zod';
import { contentPreview } from './content-preview';
import { entryView } from './entry-view';
import { createCustomSkill, importSkillDirectory } from './ingest';
import { checkedMcpDefinition } from './mcp-definition';
import { type Entry, McpSchema, RecordIdSchema, type Source } from './model';
import { type NpmReference, npmReference } from './npm-release';
import { hash, now, scanText, slug } from './safety';
import { sanitizeMcp } from './scanner';
import { reviseSkill } from './skill-revisions';
import type { Store } from './store';

const MAX_TEXT = 512 * 1024;

const CustomSkillSchema = z.object({
  name: z.string().min(1).max(64),
  description: z.string().min(1).max(1024),
  body: z.string().min(1).max(MAX_TEXT),
  tags: z.array(z.string().max(64)).max(30).default([]),
});
export type CustomSkillInput = z.input<typeof CustomSkillSchema>;

const ForkSchema = z.object({
  fromId: z.string(),
  name: z.string().max(64).optional(),
  description: z.string().max(1024).optional(),
  body: z.string().max(MAX_TEXT).optional(),
  tags: z.array(z.string().max(64)).optional(),
});
export type ForkInput = z.input<typeof ForkSchema>;

const EntryEditSchema = z.object({
  tags: z.array(z.string().min(1).max(64)).max(50),
  sourceId: z.string().optional(),
  archived: z.boolean().optional(),
  body: z.string().max(MAX_TEXT).optional(),
});
export type EntryEdit = z.input<typeof EntryEditSchema>;

const FileWriteSchema = z.object({
  path: z.string(),
  text: z.string().max(MAX_TEXT),
  executable: z.boolean().default(false),
});
export type EntryFileWrite = z.input<typeof FileWriteSchema>;

const FileRemoveSchema = z.object({ path: z.string().min(1).max(4096) });

export type EntryView = ReturnType<typeof entryView>;
export interface EntryDetail {
  entry: EntryView;
  npm?: NpmReference;
  files: ReturnType<Store['fileMetadata']>;
}

function existing(store: Store, id: string, missing = 'Entry not found'): Entry {
  const entry = store.entry(RecordIdSchema.parse(id));
  if (!entry) throw new Error(missing);
  return entry;
}

function editable(store: Store, id: string): void {
  if (!store.entry(RecordIdSchema.parse(id))?.custom)
    throw new Error('Fork upstream content before editing its files.');
}

export function entryDetail(store: Store, id: string): EntryDetail {
  const entry = existing(store, id, 'Snapshot no longer exists. Refresh the library.');
  const npm = npmReference(entry);
  return { entry: entryView(entry), files: store.fileMetadata(entry.id), ...(npm ? { npm } : {}) };
}

export function entryFile(store: Store, id: string, index: number) {
  const file = store.fileAt(RecordIdSchema.parse(id), z.number().int().min(0).parse(index));
  if (!file) throw new Error('Snapshot file not found');
  return {
    path: file.path,
    executable: file.executable,
    ...contentPreview(file.content, MAX_TEXT),
  };
}
export type EntryFile = ReturnType<typeof entryFile>;

export function writeEntryFile(store: Store, id: string, raw: unknown): Entry {
  editable(store, id);
  const value = FileWriteSchema.parse(raw);
  return reviseSkill(store, id, {
    file: {
      path: value.path,
      content: Buffer.from(value.text).toString('base64'),
      executable: value.executable,
    },
  });
}

export function removeEntryFile(store: Store, id: string, raw: unknown): Entry {
  editable(store, id);
  return reviseSkill(store, id, { removePath: FileRemoveSchema.parse(raw).path });
}

/** Tags, source and archive state apply to any entry; a body edit makes a new custom revision. */
export function editEntry(store: Store, id: string, raw: unknown): EntryView {
  const entry = existing(store, id);
  const value = EntryEditSchema.parse(raw);
  if (value.sourceId && !store.get('source', value.sourceId)) throw new Error('Unknown source');
  entry.tags = value.tags;
  if (value.archived !== undefined) entry.archived = value.archived;
  if (value.sourceId) entry.sourceId = value.sourceId;
  if (value.body !== undefined) {
    if (!entry.custom || entry.kind !== 'skill')
      throw new Error('Fork upstream content as a custom skill before editing.');
    return entryView(reviseSkill(store, entry.id, { body: value.body, tags: value.tags }));
  }
  store.saveEntry(entry);
  store.event('entry.updated', entry.name);
  return entryView(entry);
}

export function archiveEntry(store: Store, id: string): { archived: true } {
  const entry = existing(store, id);
  entry.archived = true;
  store.saveEntry(entry);
  store.event('entry.archived', `${entry.name}; installed and pinned copies remain available.`);
  return { archived: true };
}

/** Only an archived snapshot that no installation or plan still points at can be deleted. */
export function purgeEntry(store: Store, id: string): { removed: true } {
  const entry = existing(store, id);
  if (
    !entry.archived ||
    store.installations().some((location) => location.entryId === entry.id) ||
    store.planReferences(entry.id)
  )
    throw new Error('Only archived, unreferenced snapshots can be permanently deleted.');
  store.deleteEntry(entry.id);
  store.event('entry.deleted', entry.name);
  return { removed: true };
}

export function createCustom(store: Store, raw: unknown): Entry {
  return createCustomSkill(store, CustomSkillSchema.parse(raw));
}

export function forkEntry(store: Store, raw: unknown): Entry {
  const value = ForkSchema.parse(raw);
  return reviseSkill(store, value.fromId, value);
}

export function importLocalSkill(store: Store, raw: unknown, home = homedir()): Promise<Entry> {
  return importSkillDirectory(store, z.object({ path: z.string().min(1) }).parse(raw).path, home);
}

const McpEntrySchema = z.object({
  name: z.string().min(1).max(64),
  mcp: McpSchema,
  tags: z.array(z.string()).default([]),
});
export type McpEntryInput = z.input<typeof McpEntrySchema>;

/** Saves a hand-written MCP server under the shared custom source; secrets stay as placeholders. */
export function createMcpEntry(store: Store, raw: unknown): Entry {
  const value = McpEntrySchema.parse(raw);
  const mcp = McpSchema.parse(sanitizeMcp(value.mcp));
  const body = JSON.stringify(mcp, null, 2);
  const entry: Entry = {
    id: `mcp-${hash(slug(value.name) + body).slice(0, 24)}`,
    name: slug(value.name),
    kind: 'mcp',
    description: `MCP · ${mcp.command || mcp.url}`,
    tags: value.tags,
    sourceId: 'custom-mcp',
    digest: hash(body),
    custom: true,
    body,
    mcp,
    findings: scanText(body),
    updatedAt: now(),
  };
  store.put('source', {
    id: 'custom-mcp',
    name: 'Custom MCP servers',
    url: '',
    type: 'local',
    recipe: '',
    status: 'unchecked',
    notes: 'Use environment placeholders for secrets.',
  } satisfies Source);
  store.saveEntry(entry);
  store.event('mcp.created', entry.name);
  return entry;
}

/** Approves one exact clean snapshot for automatic installation; a new digest needs a new approval. */
export function trustEntry(store: Store, id: string): { approved: true; digest: string } {
  const entry = existing(store, id);
  if (!['skill', 'mcp'].includes(entry.kind) || entry.archived)
    throw new Error('Only active skill and MCP snapshots can be approved.');
  if (entry.findings.some((finding) => finding.level !== 'info'))
    throw new Error('Resolve content findings before approving automation.');
  if (entry.kind === 'mcp') checkedMcpDefinition(entry.body);
  store.put('trust', { id: entry.id, digest: entry.digest });
  store.event('entry.trusted', entry.name);
  return { approved: true, digest: entry.digest };
}

export function untrustEntry(store: Store, id: string): { approved: false } {
  RecordIdSchema.parse(id);
  store.remove('trust', id);
  store.event('entry.untrusted', store.entry(id)?.name || id);
  return { approved: false };
}
