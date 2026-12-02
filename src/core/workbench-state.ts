import type { AiFileInventory } from './ai-files';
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

export function projectCounts(store: Store): Record<string, { assets: number; copies: number }> {
  const byProject = new Map<string, { entries: Set<string>; copies: number }>();
  for (const item of store.installations()) {
    if (!item.projectId) continue;
    const group = byProject.get(item.projectId) ?? { entries: new Set<string>(), copies: 0 };
    group.entries.add(item.entryId);
    group.copies++;
    byProject.set(item.projectId, group);
  }
  return Object.fromEntries(
    Array.from(byProject, ([id, group]) => [
      id,
      { assets: group.entries.size, copies: group.copies },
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
