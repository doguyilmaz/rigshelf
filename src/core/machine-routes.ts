import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { readText } from './detect';
import { compareInventories } from './machine-compare';
import { doctorIssues, machineDoctor } from './machine-doctor';
import { buildMachineInventory, inventoryRoots } from './machine-inventory';
import { installedAgents } from './machine-scope';
import {
  applyRemotePlans,
  HOST_ALIAS,
  type RemoteRunner,
  remoteDoctor,
  remoteInventory,
  remotePrepare,
} from './machine-ssh';
import { buildSyncRequest, serverRepositories } from './machine-sync';
import type { Store } from './store';

const gitHosts = new Set(['github.com', 'gitlab.com', 'bitbucket.org']);
const MAX_SSH_CONFIG_BYTES = 1024 * 1024;
const Alias = z.string().regex(HOST_ALIAS);
const SyncInput = z.object({
  alias: Alias,
  replaceDirectives: z.boolean().default(false),
  localFiles: z.boolean().default(true),
  memory: z.boolean().default(true),
  global: z.boolean().default(true),
  commands: z.boolean().default(false),
});
const ApplyInput = z.object({ alias: Alias, planIds: z.array(z.string().uuid()).min(1).max(600) });

export function sshHostAliases(config: string): string[] {
  const aliases: string[] = [];
  for (const line of config.split('\n')) {
    const names =
      line
        .match(/^\s*host\s+(.+)$/i)?.[1]
        ?.trim()
        .split(/\s+/) ?? [];
    for (const alias of names)
      if (
        !/[*?!]/.test(alias) &&
        HOST_ALIAS.test(alias) &&
        !gitHosts.has(alias.toLowerCase()) &&
        !aliases.includes(alias)
      )
        aliases.push(alias);
  }
  return aliases;
}

/** Reaches another machine over SSH; tests pass a fixture runner and home. */
export interface MachineAccess {
  run?: RemoteRunner;
  home: string;
}

export async function machineHosts(home = homedir()): Promise<{ hosts: string[] }> {
  const config = await readText(join(home, '.ssh/config'), MAX_SSH_CONFIG_BYTES).catch(() => '');
  return { hosts: sshHostAliases(config || '') };
}

export async function compareMachine(store: Store, raw: unknown, { run, home }: MachineAccess) {
  const { alias } = z.object({ alias: Alias }).parse(raw);
  const [local, remote, there] = await Promise.all([
    buildMachineInventory({ home, roots: await inventoryRoots(store) }),
    remoteInventory(alias, { run }),
    remoteDoctor(alias, { run }),
  ]);
  const here = await machineDoctor();
  const report = compareInventories(local, remote, installedAgents(there.harnesses));
  return {
    doctor: {
      here,
      there,
      sameVersion: here.rigshelf === there.rigshelf,
      issues: [...doctorIssues(there), ...(report.warning ? [report.warning] : [])],
    },
    report,
  };
}
export type MachineComparison = Awaited<ReturnType<typeof compareMachine>>;

export async function syncMachine(store: Store, raw: unknown, { run, home }: MachineAccess) {
  const { alias, replaceDirectives, ...scope } = SyncInput.parse(raw);
  const [remote, there] = await Promise.all([
    remoteInventory(alias, { run }),
    remoteDoctor(alias, { run }),
  ]);
  const sync = await buildSyncRequest(store, await inventoryRoots(store), {
    onlyRepositories: serverRepositories(remote),
    remoteLimited: remote.subfoldersLimited,
    remoteAgents: installedAgents(there.harnesses),
    home,
    ...scope,
  });
  const prepared = await remotePrepare(alias, sync.request, { replaceDirectives, run });
  return { prepared, skipped: sync.skipped, withheld: sync.withheld };
}
export type MachineSync = Awaited<ReturnType<typeof syncMachine>>;
export type MachineSyncInput = z.input<typeof SyncInput>;

export async function applyOnMachine(raw: unknown, { run }: MachineAccess) {
  const { alias, planIds } = ApplyInput.parse(raw);
  return { results: await applyRemotePlans(alias, planIds, { run }) };
}
export type MachineApply = Awaited<ReturnType<typeof applyOnMachine>>;
