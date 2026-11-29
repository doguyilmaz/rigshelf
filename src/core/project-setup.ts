import { z } from 'zod';
import { detectProject } from './detect';
import { guidanceFindings } from './guidance';
import { type Plan, type Project, RecordIdSchema, type SetupRequest } from './model';
import { approveProject, matchesManifest, ownedProject } from './ownership';
import { executePlan } from './plan-io';
import { filePreview, planView } from './plan-view';
import { createPlan } from './planner';
import { preserveProjectInventory } from './project-inventory';
import { effectiveRules, presetChain, recommend } from './recommend';
import { recoverPlan } from './recovery';
import { checkedProject } from './safety';
import type { Store } from './store';
import { checkProject } from './watch';

const DetectSchema = z.object({
  projectPath: z.string().min(1).max(4096),
  requirements: z.string().max(10000).default(''),
  presetId: z.string().max(100).optional(),
  restorePrevious: z.boolean().default(false),
});
export type DetectInput = z.input<typeof DetectSchema>;

const ProjectEditSchema = z.object({
  name: z.string().min(1).max(200),
  stacks: z.array(z.string().max(64)).max(50),
});
export type ProjectEdit = z.input<typeof ProjectEditSchema>;

/**
 * Reads a project and recommends a kit. A returning project also gets its privately reviewed
 * setup back, as data to restore, never as new permission.
 */
export async function detectSetup(store: Store, raw: unknown) {
  const value = DetectSchema.parse(raw);
  const projectPath = await checkedProject(value.projectPath);
  const owned = await ownedProject(store, projectPath);
  const previousSetup = owned
    ? {
        providers: owned.kit.providers,
        entryIds: owned.kit.entries.map((entry) => entry.id),
        requirements: owned.kit.requirements || '',
        presetId: owned.kit.presetId,
        manifestMatches: await matchesManifest(owned),
      }
    : undefined;
  const savedPreset =
    previousSetup?.presetId && store.get('preset', previousSetup.presetId)
      ? previousSetup.presetId
      : undefined;
  const requirements =
    value.restorePrevious && previousSetup ? previousSetup.requirements : value.requirements;
  const presetId = value.presetId || (value.restorePrevious ? savedPreset : undefined);
  const detected = await detectProject(projectPath, requirements);
  const project: Project = {
    ...preserveProjectInventory(store, detected),
    ...store.get<Partial<Project>>('project-override', detected.id),
  };
  const result = recommend(store, project, presetId);
  const stacks = presetChain(store, result.presetId).flatMap((preset) => preset.stacks);
  const applicableRules = effectiveRules(store, project, stacks);
  const guidanceIssues = applicableRules
    .map((rule) => ({ id: rule.id, name: rule.name, findings: guidanceFindings(rule) }))
    .filter((rule) => rule.findings.length);
  return {
    project,
    ...result,
    guidanceIssues,
    previousSetup,
    applicableRuleIds: applicableRules.map((rule) => rule.id),
  };
}
export type DetectResult = Awaited<ReturnType<typeof detectSetup>>;

function storedPlan(store: Store, id: string): Plan {
  const plan = store.get<Plan>('plan', RecordIdSchema.parse(id));
  if (!plan) throw new Error('Plan not found');
  return plan;
}

export async function preparePlan(store: Store, raw: unknown) {
  return planView(await createPlan(store, raw as SetupRequest));
}

export function planDetail(store: Store, id: string) {
  return planView(storedPlan(store, id));
}

export function planChange(store: Store, id: string, index: number) {
  return filePreview(storedPlan(store, id), z.number().int().min(0).parse(index));
}

export async function runPlan(store: Store, id: string, direction: 'apply' | 'rollback') {
  return planView(await executePlan(store, RecordIdSchema.parse(id), direction));
}

export async function recoverPlanView(store: Store, id: string) {
  return planView(await recoverPlan(store, RecordIdSchema.parse(id)));
}

function storedProject(store: Store, id: string): Project {
  const project = store.get<Project>('project', RecordIdSchema.parse(id));
  if (!project) throw new Error('Project not found');
  return project;
}

/** The name and stacks a person sets survive later scans as a private override. */
export function editProject(store: Store, id: string, raw: unknown): Project {
  const project = storedProject(store, id);
  const value = ProjectEditSchema.parse(raw);
  store.put('project-override', { id: project.id, ...value });
  store.put('project', { ...project, ...value });
  return { ...project, ...value };
}

/** A manual check takes no options: it suggests updates and never writes to the project. */
export async function checkProjectNow(store: Store, id: string, raw: unknown = {}) {
  z.object({}).strict().parse(raw);
  return checkProject(store, storedProject(store, id).path, false);
}
export type ProjectCheck = Awaited<ReturnType<typeof checkProjectNow>>;

export async function setAutomation(
  store: Store,
  id: string,
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  const project = storedProject(store, id);
  await approveProject(store, project.path, enabled);
  store.event('automation.changed', `${project.name}: ${enabled ? 'enabled' : 'disabled'}`);
  return { enabled };
}
