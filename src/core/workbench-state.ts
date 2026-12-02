import type { AiFileInventory } from './ai-files';
import { discoveryClient } from './client-names';
import { guidanceFindings } from './guidance';
import type { Project, Rule } from './model';
import { adapters } from './providers';
import { hash } from './safety';
import { scanProgress } from './scanner';
import type { Store } from './store';

/** The large, slowly changing part of the workbench state; served separately with an ETag. */
export function assetMetadata(store: Store) {
  return { entries: store.entries(true), installations: store.installations() };
}

export function catalogState(store: Store) {
  const inventory = store.get<AiFileInventory>('global-ai-inventory', 'main');
  return {
    ...assetMetadata(store),
    globalAiFiles: inventory?.files || [],
    globalAiWarnings: inventory?.warnings || [],
  };
}

/** Changes whenever `catalogState` would return something different. */
export function catalogStateTag(store: Store, includeGlobal = true): string {
  return `"${hash(store.fingerprint(includeGlobal ? ['global-ai-inventory'] : []))}"`;
}

export type ProjectSummary = Pick<Project, 'id' | 'name' | 'path' | 'dependencies' | 'stacks'>;

export function projectSummary({ id, name, path, dependencies, stacks }: Project): ProjectSummary {
  return { id, name, path, dependencies, stacks };
}

const guidanceClients = new Map([
  ['CLAUDE.md', 'claude'],
  ['CLAUDE.local.md', 'claude'],
  ['GEMINI.md', 'gemini'],
  ['.cursorrules', 'cursor'],
  ['.clinerules', 'cline'],
  ['.windsurfrules', 'windsurf'],
  ['opencode.json', 'opencode'],
  ['opencode.jsonc', 'opencode'],
]);

function projectClients(project: Project): Set<string> {
  const clients = new Set<string>();
  const add = (provider: string) => {
    const client = discoveryClient(provider);
    if (client) clients.add(client);
  };
  const addFile = (provider: string, path: string) => {
    if (provider !== 'project') return add(provider);
    const parts = path.split('/');
    const parent = parts.at(-2);
    if (parent?.startsWith('.')) add(parent.slice(1));
    const owner = guidanceClients.get(parts.at(-1) ?? '');
    if (owner) clients.add(owner);
  };
  for (const provider of project.providers ?? []) add(provider);
  for (const path of project.documents ?? []) addFile('project', path);
  for (const files of [project.documentLocations, project.aiFileLocations])
    for (const file of files ?? []) {
      if (file.scope !== 'global') addFile(file.provider, file.path);
      for (const alias of file.observedAs ?? [])
        if (alias.scope !== 'global') addFile(alias.provider, alias.path);
    }
  return clients;
}

export function projectCounts(store: Store, families: ReadonlyMap<string, ReadonlySet<string>>) {
  type Counts = { copies: number; clients: Set<string> };
  const byProject = new Map<string, Counts>();
  for (const project of store.projects())
    byProject.set(project.id, { copies: 0, clients: projectClients(project) });
  for (const item of store.installations()) {
    if (!item.projectId || item.scope !== 'project') continue;
    const group = byProject.get(item.projectId) ?? {
      copies: 0,
      clients: new Set<string>(),
    };
    group.copies++;
    const client = discoveryClient(item.provider);
    if (client) group.clients.add(client);
    byProject.set(item.projectId, group);
  }
  return Object.fromEntries(
    Array.from(byProject, ([id, group]) => [
      id,
      {
        assets: families.get(id)?.size ?? 0,
        copies: group.copies,
        clients: [...group.clients].sort(),
      },
    ]),
  );
}

export function projectInventory(store: Store, id: string) {
  const project = store.get<Project>('project', id);
  if (!project) throw new Error('Project not found.');
  const installations = store.installations().filter((item) => item.projectId === id);
  const entries = [...new Set(installations.map((item) => item.entryId))].flatMap((key) => {
    const entry = store.metadata(key);
    return entry ? [entry] : [];
  });
  const inventory = store.get<AiFileInventory>('global-ai-inventory', 'main');
  return {
    project,
    entries,
    installations,
    globalAiFiles: inventory?.files ?? [],
    globalAiWarnings: inventory?.warnings ?? [],
  };
}

/** Everything else the workbench shell loads at start. */
export function state(store: Store) {
  const rules = store.list<Rule>('rule');
  return {
    sources: store.sources(),
    projects: store.projects(),
    presets: store.list('preset'),
    rules,
    ruleFindings: rules
      .map((rule) => ({ id: rule.id, findings: guidanceFindings(rule) }))
      .filter((rule) => rule.findings.length),
    events: store.events(),
    adapters,
    settings: store.settings(),
    lastScan: store.get('scan', 'last'),
    scan: scanProgress,
    dataDirectory: store.directory,
    approvals: store.list('approval'),
    trust: store.list('trust'),
    recoveries: store
      .list<{ id: string; state: string }>('journal')
      .filter((journal) => ['writing', 'needs-recovery'].includes(journal.state)),
    suggestions: store.list('suggestion'),
    discoveries: store.list('discovery'),
    plans: store.planSummaries(),
  };
}
