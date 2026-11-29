import { homedir } from 'node:os';
import { z } from 'zod';
import type { AiDriver } from '../platform/ai-runner';
import { getOllamaModels } from '../platform/ollama-models';
import {
  aiDraft,
  aiDraftView,
  aiProviders,
  cancelAiDraft,
  completeAiDraft,
  listAiDrafts,
  startAiDraft,
} from './ai-assistance';
import { userAiRoots } from './ai-config-roots';
import type { AiFileInventory } from './ai-files';
import { exportLibrary, importLibrary } from './backup';
import { reviewBackup } from './backup-review';
import { backupRoute } from './backup-routes';
import type { BackupTransportFactory } from './backup-transport';
import { connection } from './connection';
import { discoverSkills } from './discovery';
import { documentPlan, projectDocument } from './documents';
import { guidanceFindings } from './guidance';
import { readInventoryBaseline } from './inventory-baselines';
import { machineRoute } from './machine-routes';
import type { RemoteRunner } from './machine-ssh';
import { RecordIdSchema, type Rule } from './model';
import { adapters } from './providers';
import { readReviewResponse } from './review-response';
import { hash, redact } from './safety';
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

export function state(store: Store): unknown {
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

export async function route(
  store: Store,
  method: string,
  path: string,
  input: unknown,
  options: {
    aiDriver?: AiDriver;
    signal?: AbortSignal;
    backupTransport?: BackupTransportFactory;
    machineRunner?: RemoteRunner;
    machineHome?: string;
  } = {},
): Promise<unknown> {
  const segments = path.split('/').map((segment) => decodeURIComponent(segment));
  if (
    segments.some((segment) => !segment || segment === '.' || segment === '..') ||
    segments.length > 4
  )
    throw new Error('Invalid API route.');
  const [resource, id, action] = segments;
  if (resource === 'machines' && segments.length <= 2)
    return machineRoute(store, method, id, input, options.machineRunner, options.machineHome);
  if (id) RecordIdSchema.parse(id);
  if (method === 'GET' && resource === 'ai-config-roots' && segments.length === 1) {
    const warnings: string[] = [];
    const roots = await userAiRoots(
      homedir(),
      warnings,
      process.env,
      store.settings().aiConfigRoots,
    );
    return { roots, warnings };
  }
  if (
    [
      'backup-destinations',
      'backup-reviews',
      'backup-operations',
      'backup-merge-reviews',
      'backup-restore-reviews',
    ].includes(resource)
  )
    return backupRoute(store, method, segments, input, options);
  if (resource === 'ai') {
    if (method === 'GET' && id === 'providers' && segments.length === 2)
      return aiProviders(store.settings().aiConnections);
    if (method === 'GET' && id === 'ollama-models' && segments.length === 2)
      return getOllamaModels({ signal: options.signal });
    if (id === 'drafts') {
      if (method === 'GET' && segments.length <= 3)
        return action
          ? aiDraftView(aiDraft(store, RecordIdSchema.parse(action)))
          : listAiDrafts(store).map(aiDraftView);
      if (method === 'POST' && segments.length === 2)
        return aiDraftView(startAiDraft(store, input, options.aiDriver));
      if (method === 'POST' && action && segments.length === 4) {
        RecordIdSchema.parse(action);
        if (segments[3] === 'cancel') return aiDraftView(await cancelAiDraft(store, action));
        if (segments[3] === 'complete') return aiDraftView(completeAiDraft(store, action, input));
      }
    }
    throw new Error('Unknown AI operation.');
  }
  if (segments[3]) throw new Error('Invalid API route.');
  if (method === 'POST' && resource === 'discover') return discoverSkills(store, input);
  if (method === 'POST' && resource === 'connection') return connection(input);
  if (method === 'GET' && resource === 'state' && id === 'catalog' && segments.length === 2)
    return catalogState(store);
  if (method === 'GET' && resource === 'state' && !id) return state(store);
  if (method === 'GET' && resource === 'scan-history' && id)
    return readInventoryBaseline(store, id);
  if (method === 'POST' && resource === 'backup-review' && !id) {
    z.object({}).strict().parse(input);
    return reviewBackup(store);
  }
  if (method === 'GET' && resource === 'export') return exportLibrary(store);
  if (method === 'POST' && resource === 'import') {
    const value = z.object({ bundle: z.unknown(), apply: z.boolean().default(false) }).parse(input);
    return importLibrary(store, value.bundle, value.apply);
  }
  if (method === 'POST' && resource === 'document-plan') return documentPlan(store, input);
  if (method === 'POST' && resource === 'document') return projectDocument(store, input);
  if (method === 'POST' && resource === 'ai-review') return prepareReview(store, input);
  throw new Error('Unknown operation');
}

async function prepareReview(store: Store, raw: unknown): Promise<unknown> {
  const input = z
    .object({
      text: z.string().max(20000),
      task: z.enum(['rule', 'skill', 'requirements']).default('rule'),
    })
    .parse(raw);
  const prompt = `Review this ${input.task} for a project setup library. Preserve the author’s intent. Be concise, identify contradictions, remove unnecessary context, and propose clear scoped guidance. Never include credentials or project-private details in reusable rules. Return a proposal, not commands to execute.\n\n${redact(input.text)}`;
  const settings = store.settings();
  if (settings.aiRunner !== 'ollama')
    return {
      runner: settings.aiRunner,
      prompt,
      result: '',
      note: 'Paste this into your selected agent, or use the Rigshelf MCP server in the active session. No CLI or paid model was launched.',
    };
  if (!settings.ollamaModel) throw new Error('Choose an Ollama model in Settings first.');
  const response = await fetch('http://127.0.0.1:11434/api/generate', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: settings.ollamaModel,
      prompt,
      stream: false,
      options: { num_predict: 2000 },
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
  const result = await readReviewResponse(response);
  return {
    runner: 'ollama',
    prompt,
    result,
    note: 'Proposal only. Review before saving.',
  };
}
