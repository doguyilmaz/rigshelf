import { lstat, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';
import { checkedProject } from './safety';
import { type ScanResult, scan } from './scanner';
import type { Store } from './store';

/** Owns a background inventory job until its writes and failure receipt settle. */
export class InventoryScan {
  private pending?: Promise<void>;
  private closed = false;
  constructor(
    private store: Store,
    private runScan: () => Promise<unknown> = () => scan(store),
  ) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    if (this.closed) throw new Error('The workbench is shutting down. Reopen it before scanning.');
    if (this.pending) throw new Error('A scan is already running.');
    let settled!: Promise<void>;
    const job = Promise.resolve()
      .then(task)
      .catch((error) => {
        this.store.event('scan.failed', error instanceof Error ? error.message : 'Scan failed');
        throw error;
      })
      .finally(() => {
        if (this.pending === settled) this.pending = undefined;
      });
    settled = job.then(
      () => undefined,
      () => undefined,
    );
    this.pending = settled;
    return job;
  }

  start(): void {
    void this.run(this.runScan).catch(() => undefined);
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.pending;
  }
}

const jobs = new WeakMap<Store, InventoryScan>();
export function inventoryScan(store: Store): InventoryScan {
  let owned = jobs.get(store);
  if (!owned) {
    owned = new InventoryScan(store);
    jobs.set(store, owned);
  }
  return owned;
}

export async function resolveScanProjectPath(store: Store, rawPath: string): Promise<string> {
  const home = homedir();
  const expanded = rawPath.startsWith('~/') ? resolve(home, rawPath.slice(2)) : resolve(rawPath);
  if (expanded === '/' || expanded === home || expanded.split(sep).includes('.git'))
    throw new Error('Choose a project directory, not a home, filesystem root, or .git directory.');
  if (store.projects().some((project) => project.path === expanded)) {
    if (!(await stat(expanded).catch(() => undefined))?.isDirectory())
      throw new Error('Project directory does not exist.');
    return expanded;
  }
  const path = await checkedProject(rawPath);
  if (!(await lstat(path).catch(() => undefined))?.isDirectory())
    throw new Error('Project directory does not exist.');
  return path;
}

export async function scanSingleProject(store: Store, rawPath: string): Promise<ScanResult> {
  const path = await resolveScanProjectPath(store, rawPath);
  return inventoryScan(store).run(() =>
    scan(store, { roots: [path], globals: false, exactProject: true }),
  );
}
