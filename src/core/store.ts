import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { homedir, uptime } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { defaultDataDirectory } from './data-directory';
import { entryMetadata } from './entry-view';
import {
  contentHash,
  LEGACY_FILE,
  type LegacyItem,
  legacyPath,
  legacyStamp,
  readLegacyCatalog,
} from './legacy-catalog';
import type { Entry, Installation, PackedFile, Plan, Project, Settings, Source } from './model';
import { SettingsSchema } from './model';
import { now } from './safety';

/**
 * The private library is a folder of plain JSON and Markdown files — no database. One folder per
 * record type, one file per record, so it can be inspected, diffed, backed up or synced as files.
 */
const FORMAT = 1;
const LIBRARY = 'library';
const LOCK_STALE_MS = 30_000;
const MAX_EVENTS = 2000;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

/** A file's bytes (base64) before the open transaction changed it; absent when it did not exist. */
interface JournalItem {
  path: string;
  preimage?: string;
}

interface LegacyState {
  stamp?: string;
  hashes: Record<string, string>;
  lastEventId: number;
}

interface Manifest {
  format: number;
  revision: number;
  eventSeq: number;
  migratedFrom?: string;
}

/** Stable, filesystem-safe file name for any id; long ids fall back to a hash. */
function fileName(id: string, extension: string): string {
  const encoded = encodeURIComponent(id).replace(/\./g, '%2E').replace(/\*/g, '%2A');
  return encoded.length <= 180
    ? `${encoded}${extension}`
    : `h-${createHash('sha256').update(id).digest('hex')}${extension}`;
}

export class StoreLockedError extends Error {
  constructor() {
    super('The library is locked by another Rigshelf process. Try again in a moment.');
    this.name = 'StoreLockedError';
  }
}

export class Store {
  readonly directory: string;
  /** How long a write waits for another process holding the library lock. */
  busyTimeoutMs = 5000;
  private readonly root: string;
  private closed = false;
  private depth = 0;
  /** Preimages of files changed by the open transaction, mirrored in `.journal` for crash recovery. */
  private journal: JournalItem[] = [];
  private atomicWrite = false;
  private changed = false;
  private journaled = new Map<string, number>();
  private levelMark = 0;
  private seen = '';
  private revisionValue = 0;
  private fingerprints = new Map<string, { revision: number; digest: string }>();
  private records = new Map<string, Map<string, string>>();
  private entryCache?: Map<string, string>;
  private installationCache?: Map<string, string>;

  constructor(directory = defaultDataDirectory()) {
    this.directory = directory;
    this.root = join(directory, LIBRARY);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    chmodSync(this.root, 0o700);
    const manifest = this.readManifest();
    if (!manifest) this.initialize();
    else if (manifest.format > FORMAT)
      throw new Error('Library is newer than this application. Upgrade Rigshelf.');
    if (existsSync(this.journalPath())) {
      try {
        this.lock();
        try {
          this.recover();
        } finally {
          this.unlock();
        }
      } catch (error) {
        if (!(error instanceof StoreLockedError)) throw error;
      }
    }
    this.refresh();
    try {
      this.syncLegacyCatalog();
    } catch (error) {
      if (!(error instanceof StoreLockedError))
        this.event('legacy.sync-failed', error instanceof Error ? error.message : String(error));
    }
  }

  close(): void {
    this.closed = true;
  }

  /** Runs `fn` with the library locked; every file it wrote is restored if it throws. */
  transaction<T>(fn: () => T): T {
    this.open();
    if (this.depth > 0) {
      const mark = this.journal.length;
      const outerMark = this.levelMark;
      this.levelMark = mark;
      this.depth++;
      try {
        return fn();
      } catch (error) {
        this.rollback(mark);
        throw error;
      } finally {
        this.depth--;
        this.levelMark = outerMark;
      }
    }
    this.lock();
    this.recover();
    this.depth = 1;
    try {
      const result = fn();
      if (this.journal.length || this.changed) {
        rmSync(this.journalPath(), { force: true });
        this.bump();
      }
      return result;
    } catch (error) {
      this.rollback(0);
      throw error;
    } finally {
      this.journal = [];
      this.journaled = new Map();
      this.changed = false;
      this.levelMark = 0;
      this.depth = 0;
      this.unlock();
    }
  }

  /** Changes whenever any process writes to the library. */
  revision(): number {
    this.refresh();
    return this.revisionValue;
  }

  /** Content identity for the catalog views. Unrelated writes keep the same fingerprint. */
  fingerprint(types: readonly string[]): string {
    this.open();
    const revision = this.revision();
    const key = JSON.stringify(types);
    const cached = this.fingerprints.get(key);
    if (!this.depth && cached?.revision === revision) return cached.digest;
    const hash = createHash('sha256');
    for (const group of [
      this.entriesMap(),
      this.installationsMap(),
      ...types.map((type) => this.recordsOf(type)),
    ]) {
      hash.update(String(group.size)).update(':');
      for (const id of [...group.keys()].sort()) {
        const raw = group.get(id)!;
        hash
          .update(String(Buffer.byteLength(raw)))
          .update(':')
          .update(raw);
      }
    }
    const digest = hash.digest('hex');
    if (!this.depth) this.fingerprints.set(key, { revision, digest });
    return digest;
  }

  get<T>(type: string, id: string): T | undefined {
    const raw = this.recordsOf(type).get(id);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }
  list<T>(type: string): T[] {
    return [...this.recordsOf(type)]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([, raw]) => JSON.parse(raw) as T);
  }
  put<T extends { id: string }>(type: string, value: T): void {
    const raw = JSON.stringify(value);
    if (this.recordsOf(type).get(value.id) === raw) return;
    this.write(() => {
      this.writeFile(join(this.root, 'records', type, fileName(value.id, '.json')), raw);
      this.recordsOf(type).set(value.id, raw);
    }, true);
  }
  remove(type: string, id: string): void {
    this.write(() => {
      this.removeFile(join(this.root, 'records', type, fileName(id, '.json')));
      this.recordsOf(type).delete(id);
    }, true);
  }

  entries(includeArchived = false): Omit<Entry, 'body'>[] {
    return [...this.entriesMap().values()]
      .map((raw) => JSON.parse(raw) as Omit<Entry, 'body'>)
      .sort((left, right) => {
        const a = left.name.toLowerCase();
        const b = right.name.toLowerCase();
        return a < b ? -1 : a > b ? 1 : 0;
      })
      .map(entryMetadata)
      .filter((entry) => includeArchived || !entry.archived);
  }
  metadata(id: string): Omit<Entry, 'body'> | undefined {
    const raw = this.entriesMap().get(id);
    return raw === undefined ? undefined : entryMetadata(JSON.parse(raw));
  }
  entry(id: string): Entry | undefined {
    const raw = this.entriesMap().get(id);
    if (raw === undefined) return undefined;
    const body = this.readText(join(this.root, 'entries', fileName(id, '.md'))) ?? '';
    return { ...JSON.parse(raw), body } as Entry;
  }
  saveEntry(entry: Entry, files: PackedFile[] = []): void {
    const { body, ...metadata } = entry;
    const raw = JSON.stringify(metadata);
    this.write(() => {
      this.writeFile(join(this.root, 'entries', fileName(entry.id, '.json')), raw);
      this.writeFile(join(this.root, 'entries', fileName(entry.id, '.md')), body);
      if (files.length)
        this.writeFile(
          join(this.root, 'files', fileName(entry.id, '.json')),
          JSON.stringify(
            [...files]
              .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
              .map((file) => ({
                path: file.path,
                content: file.content,
                executable: file.executable,
              })),
          ),
        );
      this.entriesMap().set(entry.id, raw);
    });
  }
  files(id: string): PackedFile[] {
    this.open();
    const raw = this.readText(join(this.root, 'files', fileName(id, '.json')));
    return raw ? (JSON.parse(raw) as PackedFile[]) : [];
  }
  fileMetadata(id: string): { path: string; bytes: number; executable: boolean }[] {
    return this.files(id).map((file) => ({
      path: file.path,
      bytes:
        Math.floor((file.content.length * 3) / 4) -
        (file.content.endsWith('==') ? 2 : file.content.endsWith('=') ? 1 : 0),
      executable: file.executable,
    }));
  }
  fileAt(id: string, index: number): PackedFile | undefined {
    return this.files(id)[index];
  }
  deleteEntry(id: string): void {
    this.write(() => {
      this.removeFile(join(this.root, 'files', fileName(id, '.json')));
      this.removeFile(join(this.root, 'entries', fileName(id, '.json')));
      this.removeFile(join(this.root, 'entries', fileName(id, '.md')));
      this.entriesMap().delete(id);
      for (const [path, raw] of [...this.installationsMap()])
        if ((JSON.parse(raw) as Installation).entryId === id) this.dropInstallation(path);
    });
  }

  installation(value: Installation): void {
    const raw = JSON.stringify(value);
    if (this.installationsMap().get(value.path) === raw) return;
    this.write(() => {
      this.writeFile(join(this.root, 'installations', fileName(value.path, '.json')), raw);
      this.installationsMap().set(value.path, raw);
    }, true);
  }
  installations(): Installation[] {
    return [...this.installationsMap().values()].map((raw) => JSON.parse(raw) as Installation);
  }
  removeInstallation(path: string): void {
    this.write(() => this.dropInstallation(path), true);
  }

  event(action: string, detail: string): void {
    this.write(() => {
      const manifest = this.readManifest()!;
      const line = `${JSON.stringify({ id: manifest.eventSeq + 1, createdAt: now(), action, detail })}\n`;
      const path = join(this.root, 'events.jsonl');
      this.remember(path);
      const existing = this.readText(path) ?? '';
      const lines = existing ? existing.split('\n').filter(Boolean) : [];
      if (lines.length >= MAX_EVENTS)
        this.writeRaw(path, `${lines.slice(-MAX_EVENTS / 2).join('\n')}\n${line}`);
      else {
        const handle = openSync(path, 'a', 0o600);
        try {
          writeSync(handle, line);
        } finally {
          closeSync(handle);
        }
      }
      this.writeManifest({ ...manifest, eventSeq: manifest.eventSeq + 1 });
    }, true);
  }
  events(): { id: number; createdAt: string; action: string; detail: string }[] {
    this.open();
    const text = this.readText(join(this.root, 'events.jsonl')) ?? '';
    return text
      .split('\n')
      .slice(-101)
      .reverse()
      .flatMap((line) => {
        try {
          return line
            ? [
                JSON.parse(line) as {
                  id: number;
                  createdAt: string;
                  action: string;
                  detail: string;
                },
              ]
            : [];
        } catch {
          return [];
        }
      })
      .slice(0, 100);
  }

  sources(): Source[] {
    return this.list<Source>('source');
  }
  projects(): Project[] {
    return this.list<Project>('project');
  }
  planReferences(id: string): boolean {
    return this.list<Plan>('plan').some(
      (plan) => plan.status !== 'rolled-back' && plan.entries.includes(id),
    );
  }
  planSummaries(): (Omit<Plan, 'changes'> & { fileCount: number })[] {
    return this.list<Plan>('plan')
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, 100)
      .map(({ changes, ownershipBefore: _before, ownershipAfter: _after, ...rest }) => ({
        ...rest,
        fileCount: changes.length,
      }));
  }
  settings(): Settings {
    return SettingsSchema.parse(
      this.get<Settings>('settings', 'main') || {
        roots: [join(homedir(), 'Developer')],
        scanGlobals: true,
        defaultProviders: ['claude', 'codex'],
        aiRunner: 'none',
        ollamaModel: '',
        discoveryDays: 0,
        discoveryQueries: [],
      },
    );
  }

  /**
   * Carries over what an older Rigshelf, still installed alongside, wrote to `catalog.sqlite` after
   * the migration. Only records it changed are taken; when this library changed the same record
   * too, the library copy is kept and counted as a conflict.
   */
  syncLegacyCatalog(): { applied: number; conflicts: number } | undefined {
    this.open();
    const state = this.readLegacyState();
    if (!state || legacyStamp(this.directory) === state.stamp) return undefined;
    const snapshot = readLegacyCatalog(this.directory);
    const current = new Map(snapshot.items.map((item) => [item.key, item]));
    let applied = 0;
    let conflicts = 0;
    this.transaction(() => {
      for (const key of new Set([...current.keys(), ...Object.keys(state.hashes)])) {
        const targets = this.legacyTargets(key, current.get(key));
        const now = this.targetsHash(targets);
        const then =
          state.hashes[key] ?? this.targetsHash(targets.map(([path]) => [path, null] as const));
        if (now === then) continue;
        const here = this.targetsHash(
          targets.map(([path]) => [path, this.readText(path) ?? null] as const),
        );
        if (here === now) continue;
        if (here !== then) {
          conflicts++;
          continue;
        }
        for (const [path, content] of targets)
          if (content === null) this.removeFile(path);
          else this.writeFile(path, content);
        applied++;
      }
      const fresh = snapshot.events.filter((event) => event.id > state.lastEventId);
      if (fresh.length) {
        const manifest = this.readManifest()!;
        const path = join(this.root, 'events.jsonl');
        this.remember(path);
        const lines = fresh.map((event, index) =>
          JSON.stringify({ ...event, id: manifest.eventSeq + index + 1 }),
        );
        this.writeRaw(path, `${this.readText(path) ?? ''}${lines.join('\n')}\n`);
        this.writeManifest({ ...manifest, eventSeq: manifest.eventSeq + fresh.length });
      }
      this.writeLegacyState(snapshot.items, snapshot.events.at(-1)?.id ?? state.lastEventId);
    });
    this.dropCaches();
    if (applied || conflicts)
      this.event(
        'legacy.synced',
        `${applied} changes carried over from ${LEGACY_FILE}; ${conflicts} kept as changed here`,
      );
    return { applied, conflicts };
  }

  private legacyTargets(key: string, item?: LegacyItem): (readonly [string, string | null])[] {
    const [kind, first, second] = key.split('\0');
    if (kind === 'r')
      return [
        [
          join(this.root, 'records', first, fileName(second, '.json')),
          item?.kind === 'record' ? item.data : null,
        ],
      ];
    if (kind === 'e') {
      const entry = item?.kind === 'entry' ? item : undefined;
      return [
        [join(this.root, 'entries', fileName(first, '.json')), entry?.data ?? null],
        [join(this.root, 'entries', fileName(first, '.md')), entry?.body ?? null],
        [join(this.root, 'files', fileName(first, '.json')), entry?.files ?? null],
      ];
    }
    return [
      [
        join(this.root, 'installations', fileName(first, '.json')),
        item?.kind === 'installation' ? item.data : null,
      ],
    ];
  }
  private targetsHash(targets: readonly (readonly [string, string | null])[]): string {
    return contentHash(targets.map(([path, content]) => [relative(this.root, path), content]));
  }
  private readLegacyState(): LegacyState | undefined {
    const raw = this.readText(join(this.root, 'legacy.json'));
    return raw ? (JSON.parse(raw) as LegacyState) : undefined;
  }
  /** Remembers what the legacy catalog held, so a later sync can tell what changed there. */
  private writeLegacyState(items: LegacyItem[], lastEventId: number): void {
    const hashes: Record<string, string> = {};
    for (const item of items)
      hashes[item.key] = this.targetsHash(this.legacyTargets(item.key, item));
    const state: LegacyState = { stamp: legacyStamp(this.directory), hashes, lastEventId };
    this.writeRaw(join(this.root, 'legacy.json'), JSON.stringify(state));
  }

  private open(): void {
    if (this.closed) throw new Error('The library is closed.');
  }

  /**
   * Writes outside a transaction still take the lock and bump the revision. A change to one file
   * is already atomic through rename, so it skips the journal.
   */
  private write(apply: () => void, singleFile = false): void {
    this.open();
    if (this.depth > 0) {
      apply();
      return;
    }
    if (!singleFile) {
      this.transaction(apply);
      return;
    }
    this.lock();
    this.recover();
    this.depth = 1;
    this.atomicWrite = true;
    try {
      apply();
      if (this.changed) this.bump();
    } finally {
      this.changed = false;
      this.atomicWrite = false;
      this.depth = 0;
      this.unlock();
    }
  }

  private recordsOf(type: string): Map<string, string> {
    this.open();
    this.refresh();
    let map = this.records.get(type);
    if (!map) {
      map = new Map();
      for (const raw of this.readFolder(join(this.root, 'records', type), '.json')) {
        const id = (JSON.parse(raw) as { id: string }).id;
        map.set(id, raw);
      }
      this.records.set(type, map);
    }
    return map;
  }
  private entriesMap(): Map<string, string> {
    this.open();
    this.refresh();
    if (!this.entryCache) {
      this.entryCache = new Map();
      for (const raw of this.readFolder(join(this.root, 'entries'), '.json'))
        this.entryCache.set((JSON.parse(raw) as { id: string }).id, raw);
    }
    return this.entryCache;
  }
  private installationsMap(): Map<string, string> {
    this.open();
    this.refresh();
    if (!this.installationCache) {
      this.installationCache = new Map();
      for (const raw of this.readFolder(join(this.root, 'installations'), '.json'))
        this.installationCache.set((JSON.parse(raw) as Installation).path, raw);
    }
    return this.installationCache;
  }
  private dropInstallation(path: string): void {
    this.removeFile(join(this.root, 'installations', fileName(path, '.json')));
    this.installationsMap().delete(path);
  }

  /** Reloads cached records when another process (or Store) changed the library. */
  private refresh(): void {
    const path = join(this.root, 'manifest.json');
    let stamp = '';
    try {
      const info = statSync(path);
      stamp = `${info.ino}:${info.mtimeMs}:${info.size}`;
    } catch {
      stamp = 'missing';
    }
    if (stamp === this.seen) return;
    const manifest = this.readManifest();
    if (manifest && manifest.revision !== this.revisionValue) {
      this.dropCaches();
      this.revisionValue = manifest.revision;
    }
    this.seen = stamp;
  }
  private dropCaches(): void {
    this.fingerprints.clear();
    this.records = new Map();
    this.entryCache = undefined;
    this.installationCache = undefined;
  }
  private bump(): void {
    const manifest = this.readManifest() ?? { format: FORMAT, revision: 0, eventSeq: 0 };
    const next = { ...manifest, revision: manifest.revision + 1 };
    this.writeManifest(next);
    this.revisionValue = next.revision;
    const info = statSync(join(this.root, 'manifest.json'));
    this.seen = `${info.ino}:${info.mtimeMs}:${info.size}`;
  }

  private lockPath(): string {
    return join(this.root, '.lock');
  }
  private lock(): void {
    const deadline = Date.now() + this.busyTimeoutMs;
    for (;;) {
      try {
        const handle = openSync(this.lockPath(), 'wx', 0o600);
        writeSync(handle, `${process.pid} ${Date.now()}`);
        closeSync(handle);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      if (this.staleLock()) {
        rmSync(this.lockPath(), { force: true });
        continue;
      }
      if (Date.now() >= deadline) throw new StoreLockedError();
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
  /** A lock is stale when its owner process is gone, predates the last boot, or was left empty. */
  private staleLock(): boolean {
    try {
      const pid = Number(readFileSync(this.lockPath(), 'utf8').split(' ')[0]);
      if (!pid) return Date.now() - statSync(this.lockPath()).mtimeMs > LOCK_STALE_MS;
      const at = Number(readFileSync(this.lockPath(), 'utf8').split(' ')[1]);
      if (at < Date.now() - uptime() * 1000) return true;
      if (pid === process.pid) return false;
      try {
        process.kill(pid, 0);
        return false;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ESRCH';
      }
    } catch {
      return false;
    }
  }
  private unlock(): void {
    rmSync(this.lockPath(), { force: true });
  }

  private readManifest(): Manifest | undefined {
    const raw = this.readText(join(this.root, 'manifest.json'));
    return raw ? (JSON.parse(raw) as Manifest) : undefined;
  }
  private writeManifest(manifest: Manifest): void {
    this.writeRaw(join(this.root, 'manifest.json'), JSON.stringify(manifest));
  }
  private readText(path: string): string | undefined {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return undefined;
    }
  }
  private readFolder(folder: string, extension: string): string[] {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return [];
    }
    return names
      .filter((name) => name.endsWith(extension))
      .flatMap((name) => this.readText(join(folder, name)) ?? []);
  }
  private journalPath(): string {
    return join(this.root, '.journal.jsonl');
  }
  /** Saves a file's current bytes before its first change at this nesting level. */
  private remember(path: string, current?: Buffer): void {
    if (this.depth === 0 || this.atomicWrite) return;
    if ((this.journaled.get(path) ?? -1) >= this.levelMark) return;
    let preimage = current?.toString('base64');
    if (preimage === undefined)
      try {
        preimage = readFileSync(path).toString('base64');
      } catch {}
    const item = { path, preimage };
    appendFileSync(this.journalPath(), `${JSON.stringify(item)}\n`, { mode: 0o600 });
    this.journaled.set(path, this.journal.length);
    this.journal.push(item);
  }
  /** Restores every file changed since `mark`, newest first. */
  private rollback(mark: number): void {
    const undone = this.journal.slice(mark);
    if (!undone.length) return;
    this.restore(undone);
    this.journal = this.journal.slice(0, mark);
    this.journaled = new Map(this.journal.map((item, index) => [item.path, index]));
    if (mark === 0) rmSync(this.journalPath(), { force: true });
    else
      this.writeRaw(
        this.journalPath(),
        this.journal.map((item) => `${JSON.stringify(item)}\n`).join(''),
      );
    this.dropCaches();
    this.bump();
  }
  private restore(items: JournalItem[]): void {
    for (const item of [...items].reverse()) {
      if (item.preimage !== undefined)
        this.writeRaw(item.path, Buffer.from(item.preimage, 'base64'));
      else rmSync(item.path, { force: true });
    }
  }
  /** Undoes a transaction left half-applied by a process that exited mid-write. */
  private recover(): void {
    const text = this.readText(this.journalPath());
    if (text === undefined) return;
    const items = text.split('\n').flatMap((line) => {
      try {
        return line ? [JSON.parse(line) as JournalItem] : [];
      } catch {
        return [];
      }
    });
    this.restore(items);
    rmSync(this.journalPath(), { force: true });
    this.dropCaches();
    this.bump();
  }
  private writeFile(path: string, content: string): void {
    let current: Buffer | undefined;
    try {
      current = readFileSync(path);
    } catch {}
    if (current?.equals(Buffer.from(content))) return;
    this.remember(path, current);
    this.writeRaw(path, content);
    this.changed = true;
  }
  private removeFile(path: string): void {
    if (!existsSync(path)) return;
    this.remember(path);
    rmSync(path, { force: true });
    this.changed = true;
  }
  /** Atomic replace: readers in other processes never see a half-written file. */
  private writeRaw(path: string, content: string | Buffer): void {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, content, { mode: 0o600 });
    renameSync(temporary, path);
  }

  /** First start: create an empty library, or move an older catalog file into plain files. */
  private initialize(): void {
    this.lock();
    try {
      if (this.readManifest()) return;
      const migrating = existsSync(legacyPath(this.directory));
      let eventSeq = 0;
      if (migrating) {
        const snapshot = readLegacyCatalog(this.directory);
        for (const item of snapshot.items)
          for (const [path, content] of this.legacyTargets(item.key, item))
            if (content !== null) this.writeRaw(path, content);
        if (snapshot.events.length)
          this.writeRaw(
            join(this.root, 'events.jsonl'),
            `${snapshot.events.map((event) => JSON.stringify(event)).join('\n')}\n`,
          );
        eventSeq = snapshot.events.at(-1)?.id ?? 0;
        this.writeLegacyState(snapshot.items, eventSeq);
      }
      this.writeManifest({
        format: FORMAT,
        revision: 1,
        eventSeq,
        ...(migrating ? { migratedFrom: LEGACY_FILE } : {}),
      });
    } finally {
      this.unlock();
    }
  }
}
