import { Database } from 'bun:sqlite';
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Store } from '../src/core/store';

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});
async function folder(): Promise<string> {
  const parent = resolve('.local/tests');
  mkdirSync(parent, { recursive: true });
  const path = await realpath(await mkdtemp(join(parent, 'store-')));
  folders.push(path);
  return path;
}

test('the library is plain files with readable names', async () => {
  const directory = await folder();
  const store = new Store(directory);
  store.put('project', { id: '/Users/me/app', name: 'app' });
  store.event('scan', 'done');
  const root = join(directory, 'library');
  expect(existsSync(join(directory, 'catalog.sqlite'))).toBe(false);
  expect(readdirSync(join(root, 'records', 'project'))).toEqual(['%2FUsers%2Fme%2Fapp.json']);
  expect(
    JSON.parse(readFileSync(join(root, 'records', 'project', '%2FUsers%2Fme%2Fapp.json'), 'utf8')),
  ).toEqual({
    id: '/Users/me/app',
    name: 'app',
  });
  expect(store.events()[0]).toMatchObject({ id: 1, action: 'scan', detail: 'done' });
});

test('a failed transaction restores every file it touched', async () => {
  const store = new Store(await folder());
  store.put('rule', { id: 'kept', text: 'before' });
  expect(() =>
    store.transaction(() => {
      store.put('rule', { id: 'kept', text: 'after' });
      store.put('rule', { id: 'new', text: 'temporary' });
      throw new Error('stop');
    }),
  ).toThrow('stop');
  expect(store.list('rule')).toEqual([{ id: 'kept', text: 'before' }]);
  expect(new Store(store.directory).list('rule')).toEqual([{ id: 'kept', text: 'before' }]);
});

test('a second connection sees writes from the first', async () => {
  const directory = await folder();
  const first = new Store(directory);
  const second = new Store(directory);
  expect(second.list('source')).toEqual([]);
  first.put('source', { id: 'a', name: 'A' });
  expect(second.get('source', 'a')).toEqual({ id: 'a', name: 'A' });
  second.remove('source', 'a');
  expect(first.get('source', 'a')).toBeUndefined();
});

test('an older catalog file is migrated once and left untouched', async () => {
  const directory = await folder();
  const legacy = new Database(join(directory, 'catalog.sqlite'));
  legacy.exec('PRAGMA journal_mode=WAL');
  legacy.exec(`
    CREATE TABLE records (type TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(type,id));
    CREATE TABLE entries (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, source_id TEXT NOT NULL, data TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE files (entry_id TEXT NOT NULL, path TEXT NOT NULL, content TEXT NOT NULL, executable INTEGER NOT NULL, PRIMARY KEY(entry_id,path));
    CREATE TABLE installations (path TEXT PRIMARY KEY, entry_id TEXT NOT NULL, project_id TEXT, data TEXT NOT NULL);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
  `);
  const metadata = {
    id: 'e1',
    name: 'Demo',
    kind: 'skill',
    sourceId: 's1',
    tags: [],
    archived: false,
  };
  legacy
    .query('INSERT INTO records VALUES (?,?,?)')
    .run('source', 's1', JSON.stringify({ id: 's1', name: 'S' }));
  legacy
    .query('INSERT INTO entries VALUES (?,?,?,?,?,?)')
    .run('e1', 'Demo', 'skill', 's1', JSON.stringify(metadata), '# Demo');
  legacy.query('INSERT INTO files VALUES (?,?,?,?)').run('e1', 'run.sh', 'ZWNobw==', 1);
  legacy
    .query('INSERT INTO installations VALUES (?,?,?,?)')
    .run(
      '/p/.claude/skills/demo',
      'e1',
      null,
      JSON.stringify({ path: '/p/.claude/skills/demo', entryId: 'e1' }),
    );
  legacy
    .query('INSERT INTO events(id, created_at, action, detail) VALUES (?,?,?,?)')
    .run(41, '2026-01-01', 'import', 'x');
  legacy.close();
  const before = readFileSync(join(directory, 'catalog.sqlite'));

  const store = new Store(directory);
  expect(store.get('source', 's1')).toEqual({ id: 's1', name: 'S' });
  expect(store.entry('e1')?.body).toBe('# Demo');
  expect(store.files('e1')).toEqual([{ path: 'run.sh', content: 'ZWNobw==', executable: true }]);
  expect(store.fileMetadata('e1')[0].bytes).toBe(4);
  expect(store.installations() as unknown[]).toEqual([
    { path: '/p/.claude/skills/demo', entryId: 'e1' },
  ]);
  expect(store.events()[0]).toMatchObject({ id: 41, action: 'import' });
  store.event('next', 'y');
  expect(store.events()[0].id).toBe(42);
  store.deleteEntry('e1');
  expect(new Store(directory).entry('e1')).toBeUndefined();
  expect(readFileSync(join(directory, 'catalog.sqlite')).equals(before)).toBe(true);
});

test('a lock left by a process that exited is taken over; a live one is respected', async () => {
  const store = new Store(await folder());
  const lock = join(store.directory, 'library', '.lock');
  writeFileSync(lock, `999999 ${Date.now()}`);
  store.put('rule', { id: 'after-crash' });
  expect(store.get('rule', 'after-crash')).toEqual({ id: 'after-crash' });
  writeFileSync(lock, `${process.ppid} ${Date.now()}`);
  store.busyTimeoutMs = 0;
  expect(() => store.put('rule', { id: 'blocked' })).toThrow('locked');
});

test('a transaction killed halfway is undone on the next start', async () => {
  const directory = await folder();
  const store = new Store(directory);
  store.put('rule', { id: 'a', text: 'before' });
  const child = Bun.spawnSync([
    process.execPath,
    '-e',
    `const { Store } = require(${JSON.stringify(resolve('src/core/store.ts'))});
     const store = new Store(${JSON.stringify(directory)});
     store.transaction(() => {
       store.put('rule', { id: 'a', text: 'half' });
       store.put('rule', { id: 'b', text: 'half' });
       process.kill(process.pid, 'SIGKILL');
     });`,
  ]);
  expect(child.exitCode).not.toBe(0);
  expect(existsSync(join(directory, 'library', '.journal.jsonl'))).toBe(true);
  const after = new Store(directory);
  expect(after.list('rule')).toEqual([{ id: 'a', text: 'before' }]);
  expect(existsSync(join(directory, 'library', '.journal.jsonl'))).toBe(false);
  expect(store.list('rule')).toEqual([{ id: 'a', text: 'before' }]);
});

test('a failed inner transaction is undone while the outer one continues', async () => {
  const store = new Store(await folder());
  store.transaction(() => {
    store.put('rule', { id: 'outer', text: 'kept' });
    try {
      store.transaction(() => {
        store.put('rule', { id: 'outer', text: 'inner' });
        store.put('rule', { id: 'inner', text: 'dropped' });
        throw new Error('inner');
      });
    } catch {}
    store.put('rule', { id: 'late', text: 'kept' });
  });
  expect(new Store(store.directory).list('rule')).toEqual([
    { id: 'late', text: 'kept' },
    { id: 'outer', text: 'kept' },
  ]);
});

test('writes an older install makes to catalog.sqlite after migration are carried over', async () => {
  const directory = await folder();
  const legacy = new Database(join(directory, 'catalog.sqlite'));
  legacy.exec('PRAGMA journal_mode=WAL');
  legacy.exec(`
    CREATE TABLE records (type TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(type,id));
    CREATE TABLE entries (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, source_id TEXT NOT NULL, data TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE files (entry_id TEXT NOT NULL, path TEXT NOT NULL, content TEXT NOT NULL, executable INTEGER NOT NULL, PRIMARY KEY(entry_id,path));
    CREATE TABLE installations (path TEXT PRIMARY KEY, entry_id TEXT NOT NULL, project_id TEXT, data TEXT NOT NULL);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
  `);
  const record = legacy.query('INSERT OR REPLACE INTO records VALUES (?,?,?)');
  const put = (type: string, id: string, value: object) =>
    record.run(type, id, JSON.stringify({ id, ...value }));
  put('rule', 'changed-there', { text: 'v1' });
  put('rule', 'changed-both', { text: 'v1' });
  put('rule', 'deleted-there', { text: 'v1' });
  put('rule', 'untouched', { text: 'v1' });
  legacy
    .query('INSERT INTO installations VALUES (?,?,?,?)')
    .run('/p/a', 'e1', null, JSON.stringify({ path: '/p/a', entryId: 'e1' }));
  legacy.query('INSERT INTO events(created_at, action, detail) VALUES (?,?,?)').run('t1', 'a', '1');
  legacy.close();

  const store = new Store(directory);
  store.put('rule', { id: 'changed-both', text: 'edited here' });
  store.put('rule', { id: 'added-here', text: 'new here' });

  const older = new Database(join(directory, 'catalog.sqlite'));
  const again = older.query('INSERT OR REPLACE INTO records VALUES (?,?,?)');
  again.run('rule', 'changed-there', JSON.stringify({ id: 'changed-there', text: 'v2' }));
  again.run('rule', 'changed-both', JSON.stringify({ id: 'changed-both', text: 'v2' }));
  again.run('rule', 'added-there', JSON.stringify({ id: 'added-there', text: 'v1' }));
  older.query('DELETE FROM records WHERE id = ?').run('deleted-there');
  older.query('DELETE FROM installations').run();
  older.query('INSERT INTO events(created_at, action, detail) VALUES (?,?,?)').run('t2', 'b', '2');
  older.close();

  expect(store.syncLegacyCatalog()).toEqual({ applied: 4, conflicts: 1 });
  expect(store.list('rule')).toEqual([
    { id: 'added-here', text: 'new here' },
    { id: 'added-there', text: 'v1' },
    { id: 'changed-both', text: 'edited here' },
    { id: 'changed-there', text: 'v2' },
    { id: 'untouched', text: 'v1' },
  ]);
  expect(store.installations()).toEqual([]);
  expect(store.events().map((event) => event.action)).toEqual(['legacy.synced', 'b', 'a']);
  expect(store.syncLegacyCatalog()).toBeUndefined();
  expect(new Store(directory).list('rule')).toHaveLength(5);
});
