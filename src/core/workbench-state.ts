import type { AiFileInventory } from './ai-files';
import { guidanceFindings } from './guidance';
import type { Rule } from './model';
import { adapters } from './providers';
import { hash } from './safety';
import { scanProgress } from './scanner';
import type { Store } from './store';

/** The large, slowly changing part of the workbench state; served separately with an ETag. */
export function catalogState(store: Store) {
  const inventory = store.get<AiFileInventory>('global-ai-inventory', 'main');
  return {
    entries: store.entries(true),
    installations: store.installations(),
    globalAiFiles: inventory?.files || [],
    globalAiWarnings: inventory?.warnings || [],
  };
}

/** Changes whenever `catalogState` would return something different. */
export function catalogStateTag(store: Store): string {
  return `"${hash(store.fingerprint(['global-ai-inventory']))}"`;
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
