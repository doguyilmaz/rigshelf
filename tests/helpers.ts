import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  removePreset,
  removeRule,
  savePreset,
  saveRule,
  updatePreset,
  updateRule,
} from '../src/core/definitions';
import { createCustomSkill } from '../src/core/ingest';
import type { Rule } from '../src/core/model';
import { seed } from '../src/core/seeds';
import { Store } from '../src/core/store';

export async function fixture(): Promise<{
  root: string;
  project: string;
  home: string;
  store: Store;
  cleanup: () => Promise<void>;
}> {
  const parent = resolve('.local/tests');
  await mkdir(parent, { recursive: true });
  const root = await realpath(await mkdtemp(join(parent, 'case-')));
  const project = join(root, 'project');
  const home = join(root, 'home');
  await mkdir(project);
  await mkdir(home);
  const store = new Store(join(root, 'data'));
  seed(store);
  // Tests opt into capabilities explicitly; retain only the reusable source/preset/rule defaults.
  for (const entry of store.entries(true)) store.deleteEntry(entry.id);
  return {
    root,
    project,
    home,
    store,
    cleanup: async () => {
      store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
export function sampleSkill(store: Store, name = 'project-guide') {
  return createCustomSkill(store, {
    name,
    description: `Use ${name} for a focused project workflow.`,
    body: 'Use clear inputs and return a useful result.',
    tags: ['typescript'],
  });
}

export function sampleRule(store: Store, id = 'shared-guidance'): Rule {
  const rule: Rule = {
    id,
    name: 'Shared guidance',
    scope: 'global',
    content: 'Keep changes small and explain material limitations.',
    enabled: true,
    priority: 10,
    provenance: 'Custom',
  };
  store.put('rule', rule);
  return rule;
}

/** Backdates an entry so update ordering can be tested without waiting. */
export function setUpdatedAt(store: Store, id: string, at: string): void {
  const entry = store.entry(id);
  if (!entry) throw new Error(`Missing entry ${id}`);
  store.saveEntry({ ...entry, updatedAt: at });
}

/** A port the OS just reported free, for servers whose port must be known up front. */
export function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const { port } = probe;
  probe.stop(true);
  return port;
}

/** The definition operations the HTTP API exposes, as promises so tests can assert rejections. */
export const definitions = {
  createPreset: async (store: Store, value: unknown) =>
    savePreset(store, value, { createOnly: true }),
  putPreset: async (store: Store, value: unknown) => savePreset(store, value),
  updatePreset: async (store: Store, id: string, input: unknown) => updatePreset(store, id, input),
  removePreset: async (store: Store, id: string, input?: unknown) => removePreset(store, id, input),
  createRule: async (store: Store, value: unknown) => saveRule(store, value, { createOnly: true }),
  putRule: async (store: Store, value: unknown) => saveRule(store, value),
  updateRule: async (store: Store, id: string, input: unknown) => updateRule(store, id, input),
  removeRule: async (store: Store, id: string, input?: unknown) => removeRule(store, id, input),
};
