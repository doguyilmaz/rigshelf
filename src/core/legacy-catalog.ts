import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { join } from 'node:path';

/** Reads the `catalog.sqlite` earlier Rigshelf versions (and an older install still running) keep. */
export type LegacyItem =
  | { key: string; kind: 'record'; type: string; id: string; data: string }
  | { key: string; kind: 'entry'; id: string; data: string; body: string; files: string | null }
  | { key: string; kind: 'installation'; path: string; data: string };

export interface LegacyEvent {
  id: number;
  createdAt: string;
  action: string;
  detail: string;
}

export const LEGACY_FILE = 'catalog.sqlite';

export function legacyPath(directory: string): string {
  return join(directory, LEGACY_FILE);
}

/** Changes whenever an older Rigshelf writes to the catalog, including into its WAL. */
export function legacyStamp(directory: string): string | undefined {
  const stamp = (path: string) => {
    try {
      const info = statSync(path);
      return `${info.size}:${info.mtimeMs}`;
    } catch {
      return '-';
    }
  };
  const main = stamp(legacyPath(directory));
  return main === '-' ? undefined : `${main}|${stamp(`${legacyPath(directory)}-wal`)}`;
}

export function contentHash(files: readonly (readonly [string, string | null])[]): string {
  const digest = createHash('sha256');
  for (const [path, content] of files) digest.update(`${path}\0${content ?? '\u0001'}\0`);
  return digest.digest('hex');
}

export function readLegacyCatalog(directory: string): {
  items: LegacyItem[];
  events: LegacyEvent[];
} {
  const { Database } = require('bun:sqlite') as typeof import('bun:sqlite');
  // Read/write so a WAL catalog can be opened; nothing is written, only the journal is checkpointed.
  const legacy = new Database(legacyPath(directory));
  try {
    const items: LegacyItem[] = [];
    for (const row of legacy.query('SELECT type, id, data FROM records').all() as {
      type: string;
      id: string;
      data: string;
    }[])
      items.push({ key: `r\0${row.type}\0${row.id}`, kind: 'record', ...row });
    const files = new Map<string, { path: string; content: string; executable: boolean }[]>();
    for (const row of legacy
      .query('SELECT entry_id, path, content, executable FROM files ORDER BY entry_id, path')
      .all() as { entry_id: string; path: string; content: string; executable: number }[]) {
      const list = files.get(row.entry_id) ?? [];
      list.push({ path: row.path, content: row.content, executable: Boolean(row.executable) });
      files.set(row.entry_id, list);
    }
    for (const row of legacy.query('SELECT id, data, body FROM entries').all() as {
      id: string;
      data: string;
      body: string;
    }[]) {
      const list = files.get(row.id);
      items.push({
        key: `e\0${row.id}`,
        kind: 'entry',
        ...row,
        files: list ? JSON.stringify(list) : null,
      });
    }
    for (const row of legacy.query('SELECT path, data FROM installations').all() as {
      path: string;
      data: string;
    }[])
      items.push({ key: `i\0${row.path}`, kind: 'installation', ...row });
    const events = legacy
      .query(
        'SELECT id, created_at AS createdAt, action, detail FROM events ORDER BY id DESC LIMIT 1000',
      )
      .all() as LegacyEvent[];
    return { items, events: events.reverse() };
  } finally {
    legacy.close();
  }
}
