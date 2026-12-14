import { Schema, SchemaTransformation } from 'effect';
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api';
import type { AiDraftView } from '../core/ai-assistance';
import type { ObservedAiRoots } from '../core/ai-config-roots';
import type {
  applyMerge,
  applyRestore,
  BackupHistoryInput,
  BackupInspectInput,
  BackupRestoreReviewInput,
  backupDestinations,
  backupOperation,
  backupOperations,
  backupReview,
  cancelOperation,
  closePullRequest,
  destinationHistory,
  inspectChange,
  operationStatus,
  retryOperation,
  reviewDestination,
  reviewMerge,
  reviewRestore,
  saveDestination,
  syncReview,
  testDestination,
} from '../core/backup-commands';
import type { BackupReview } from '../core/backup-review';
import type { ConnectionInput, ConnectionSettings } from '../core/connection';
import type { Discovery } from '../core/discovery';
import type {
  DocumentPlanInput,
  ProjectDocumentInput,
  ProjectDocumentView,
} from '../core/documents';
import type {
  CustomSkillInput,
  EntryDetail,
  EntryEdit,
  EntryFile,
  EntryFileWrite,
  EntryView,
  ForkInput,
  McpEntryInput,
} from '../core/entries';
import type {
  MachineApply,
  MachineComparison,
  MachineSync,
  MachineSyncInput,
} from '../core/machine-routes';
import type {
  Entry,
  Preset,
  PresetInput,
  Project,
  Rule,
  RuleInput,
  Settings,
  SettingsInput,
  SetupRequest,
  Source,
} from '../core/model';
import type { FilePreview, PlanView } from '../core/plan-view';
import type { DetectInput, DetectResult, ProjectCheck, ProjectEdit } from '../core/project-setup';
import type { SourceEdit, SourceIndex, SourceInput } from '../core/source-library';
import type { projectCounts, projectInventory } from '../core/workbench-state';
import type { AiRunnerOption } from '../platform/ai-runner';
import type { OllamaModel } from '../platform/ollama-models';
import {
  AddLinks,
  AddResult,
  AgentIntegration,
  AiPreferences,
  ApplyEdit,
  ApplyUpdates,
  AssetPage,
  AssetQueryParams,
  AssetSummary,
  ChangeSet,
  CheckSummary,
  CheckUpdates,
  Conversation,
  CopyDocument,
  CreateMcp,
  CreatePlugin,
  CreateSkill,
  DocumentBackup,
  DocumentContent,
  EmbeddingChoiceInput,
  EmbeddingStatus,
  FixInput,
  HealthIssue,
  InstallResult,
  InstallSkill,
  KeyInput,
  KitCreate,
  KitItem,
  KitPin,
  KitSummary,
  McpProbe,
  McpTarget,
  PolicyPatch,
  ProvidersView,
  Release,
  Report,
  ReportInput,
  Resolution,
  ResolveInput,
  RestoreDocument,
  SaveDocument,
  ScanCheckpoint,
  ScanProgress,
  ScanResult,
  SecretStatus,
  Shelf,
  TaskChoices,
  UndoUpdate,
  UpdateDiff,
  UpdateList,
  UpdatePolicy,
  UpdateReceipt,
} from './schemas';

/**
 * The workbench API, defined once. The server implements it with `HttpApiBuilder`; the web client
 * reads its types only, so no Effect runtime ships to the browser for it.
 */

/** Error bodies keep the `{ error }` field the interface already reads. */
export class BadRequest extends Schema.TaggedError<BadRequest>()(
  'BadRequest',
  { error: Schema.String },
  { httpApiStatus: 400 },
) {}
export class NotFound extends Schema.TaggedError<NotFound>()(
  'NotFound',
  { error: Schema.String },
  { httpApiStatus: 404 },
) {}
export class Conflict extends Schema.TaggedError<Conflict>()(
  'Conflict',
  { error: Schema.String },
  { httpApiStatus: 409 },
) {}

/**
 * A body the core validates itself with its own schema (and its own messages); the endpoint only
 * carries the type, so the contract stays typed without a second validator.
 */
const Validated = <T>() =>
  Schema.declare<T>((_value): _value is T => true, {
    toCodecJson: () =>
      Schema.link<T>()(
        Schema.Json,
        SchemaTransformation.transform({
          decode: (value) => value as T,
          // Optional fields may hold `undefined`, which plain JSON omits.
          encode: (value) => JSON.parse(JSON.stringify(value ?? null)),
        }),
      ),
  });

const EntryId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const RecordId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(200),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
);

export class SystemGroup extends HttpApiGroup.make('system').add(
  HttpApiEndpoint.get('health', '/health', { success: Schema.Array(HealthIssue) }),
  HttpApiEndpoint.get('shelves', '/shelves', { success: Schema.Array(Shelf) }),
  HttpApiEndpoint.get('release', '/release', { success: Release }),
  HttpApiEndpoint.get('integrations', '/integrations', { success: Schema.Array(AgentIntegration) }),
  HttpApiEndpoint.post('connectAgent', '/integrations', {
    payload: Schema.Struct({ agent: Schema.String.check(Schema.isMaxLength(40)) }),
    success: AgentIntegration,
    error: BadRequest,
  }),
) {}

export class ReportsGroup extends HttpApiGroup.make('reports').add(
  HttpApiEndpoint.get('list', '/reports', { success: Schema.Array(Report) }),
  HttpApiEndpoint.post('record', '/reports', {
    payload: ReportInput,
    success: Report,
    error: BadRequest,
  }),
) {}

export class McpGroup extends HttpApiGroup.make('mcp').add(
  HttpApiEndpoint.post('target', '/mcp/target', {
    payload: Schema.Struct({ id: EntryId }),
    success: McpTarget,
    error: BadRequest,
  }),
  HttpApiEndpoint.post('test', '/mcp/test', {
    payload: Schema.Struct({ id: EntryId, digest: Schema.String.check(Schema.isMaxLength(64)) }),
    success: McpProbe,
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.post('connection', '/connection', {
    payload: Validated<ConnectionInput>(),
    success: Validated<ConnectionSettings>(),
    error: BadRequest,
  }),
) {}

export class AssetsGroup extends HttpApiGroup.make('assets').add(
  HttpApiEndpoint.get('list', '/assets', { query: AssetQueryParams, success: AssetPage }),
  HttpApiEndpoint.get('get', '/asset', {
    query: { id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)) },
    success: AssetSummary,
    error: NotFound,
  }),
) {}

export class InboxGroup extends HttpApiGroup.make('inbox').add(
  HttpApiEndpoint.get('changes', '/inbox', { success: ChangeSet }),
  HttpApiEndpoint.post('seen', '/inbox/seen', { success: Schema.Struct({ ok: Schema.Boolean }) }),
) {}

export class KitsGroup extends HttpApiGroup.make('kits').add(
  HttpApiEndpoint.get('list', '/kits', { success: Schema.Array(KitSummary) }),
  HttpApiEndpoint.get('items', '/kit/items', {
    query: { id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)) },
    success: Schema.Array(KitItem),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('unmatched', '/kit/unmatched', {
    query: { id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)) },
    success: Schema.Array(Schema.String),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('pin', '/kit/pin', {
    payload: KitPin,
    success: KitSummary,
    error: BadRequest,
  }),
  HttpApiEndpoint.post('create', '/kit/create', {
    payload: KitCreate,
    success: KitSummary,
    error: BadRequest,
  }),
) {}

export class UpdatesGroup extends HttpApiGroup.make('updates').add(
  HttpApiEndpoint.get('list', '/updates', {
    query: { project: Schema.optional(Schema.String.check(Schema.isMaxLength(200))) },
    success: UpdateList,
  }),
  HttpApiEndpoint.post('check', '/updates/check', { payload: CheckUpdates, success: CheckSummary }),
  HttpApiEndpoint.get('diff', '/updates/diff', {
    query: { path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)) },
    success: UpdateDiff,
    error: BadRequest,
  }),
  HttpApiEndpoint.post('apply', '/updates/apply', {
    payload: ApplyUpdates,
    success: UpdateReceipt,
    error: BadRequest,
  }),
  HttpApiEndpoint.post('undo', '/updates/undo', {
    payload: UndoUpdate,
    success: UpdateReceipt,
    error: BadRequest,
  }),
  HttpApiEndpoint.get('policy', '/updates/policy', { success: UpdatePolicy }),
  HttpApiEndpoint.post('setPolicy', '/updates/policy', {
    payload: PolicyPatch,
    success: UpdatePolicy,
  }),
) {}

const AssetId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096));

export class DocumentsGroup extends HttpApiGroup.make('documents').add(
  HttpApiEndpoint.get('read', '/document', {
    query: { id: AssetId },
    success: DocumentContent,
    error: BadRequest,
  }),
  HttpApiEndpoint.post('save', '/document', {
    payload: SaveDocument,
    success: DocumentContent,
    error: BadRequest,
  }),
  HttpApiEndpoint.get('backups', '/document/backups', {
    query: { id: AssetId },
    success: Schema.Array(DocumentBackup.mapFields(({ content: _content, ...rest }) => rest)),
  }),
  HttpApiEndpoint.post('projectDocument', '/project-document', {
    payload: Validated<ProjectDocumentInput>(),
    success: Validated<ProjectDocumentView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('plan', '/document-plan', {
    payload: Validated<DocumentPlanInput>(),
    success: Validated<PlanView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('copy', '/document/copy', {
    payload: CopyDocument,
    success: Schema.Struct({ path: Schema.String, replaced: Schema.Boolean }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('restore', '/document/restore', {
    payload: RestoreDocument,
    success: DocumentContent,
    error: BadRequest,
  }),
) {}

export class LinksGroup extends HttpApiGroup.make('links').add(
  HttpApiEndpoint.post('resolve', '/link/resolve', {
    payload: ResolveInput,
    success: Schema.Array(Resolution),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('add', '/link/add', { payload: AddLinks, success: AddResult }),
) {}

export class InstallGroup extends HttpApiGroup.make('install').add(
  HttpApiEndpoint.post('skill', '/install/skill', {
    payload: InstallSkill,
    success: InstallResult,
    error: BadRequest,
  }),
) {}

const ConversationId = { id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)) };

/** Model calls, the Assistant's saved conversations and its creators; the chat stream is separate. */
export class AiGroup extends HttpApiGroup.make('ai').add(
  HttpApiEndpoint.get('providers', '/ai/providers', { success: ProvidersView }),
  HttpApiEndpoint.get('models', '/ai/models', {
    query: { provider: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)) },
    success: Schema.Array(Schema.String),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('preferences', '/ai/preferences', {
    payload: Schema.Struct({ tasks: TaskChoices }),
    success: AiPreferences,
  }),
  HttpApiEndpoint.post('key', '/ai/keys', {
    payload: KeyInput,
    success: Schema.Struct({ name: Schema.String, status: SecretStatus }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('fix', '/ai/fix', {
    payload: FixInput,
    success: Schema.Struct({ text: Schema.String }),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('conversations', '/ai/conversations', {
    success: Schema.Array(Conversation.mapFields(({ messages: _messages, ...rest }) => rest)),
  }),
  HttpApiEndpoint.get('conversation', '/ai/conversation', {
    query: ConversationId,
    success: Conversation,
    error: BadRequest,
  }),
  HttpApiEndpoint.post('deleteConversation', '/ai/conversation/delete', {
    payload: Schema.Struct(ConversationId),
    success: Schema.Struct({ ok: Schema.Boolean }),
  }),
  HttpApiEndpoint.get('current', '/ai/current', {
    query: ConversationId,
    success: Schema.Struct({
      content: Schema.String,
      editable: Schema.Boolean,
      revision: Schema.String,
      scope: Schema.optional(Schema.String),
    }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('apply', '/ai/apply', {
    payload: ApplyEdit,
    success: Schema.Struct({ ok: Schema.Literal(true) }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('createSkill', '/ai/create-skill', {
    payload: CreateSkill,
    success: Schema.Struct({ entryId: Schema.String, installed: Schema.Array(Schema.String) }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('createMcp', '/ai/create-mcp', {
    payload: CreateMcp,
    success: Schema.Struct({ entryId: Schema.String }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('createPlugin', '/ai/create-plugin', {
    payload: CreatePlugin,
    success: Schema.Struct({ path: Schema.String, skills: Schema.Array(Schema.String) }),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('embeddings', '/ai/embeddings', { success: EmbeddingStatus }),
  HttpApiEndpoint.post('chooseEmbeddings', '/ai/embeddings/choose', {
    payload: EmbeddingChoiceInput,
    success: EmbeddingStatus,
    error: BadRequest,
  }),
  HttpApiEndpoint.post('buildEmbeddings', '/ai/embeddings/build', {
    success: Schema.Struct({ embedded: Schema.Number }),
    error: BadRequest,
  }),
) {}

/** Machine scans: progress, starting one, and the inventory checkpoints each scan leaves. */
export class ScanGroup extends HttpApiGroup.make('scan').add(
  HttpApiEndpoint.get('progress', '/scan', { success: ScanProgress }),
  HttpApiEndpoint.post('start', '/scan', {
    success: Schema.Struct({ started: Schema.Boolean }),
    error: Conflict,
  }),
  HttpApiEndpoint.post('project', '/project-scan', {
    payload: Schema.Struct({
      projectPath: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
    }),
    success: ScanResult,
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.get('history', '/scan-history', { success: Schema.Array(ScanCheckpoint) }),
  HttpApiEndpoint.get('checkpoint', '/scan-history/:id', {
    params: { id: RecordId },
    success: Validated<unknown>(),
    error: BadRequest,
  }),
) {}

export class SettingsGroup extends HttpApiGroup.make('settings').add(
  HttpApiEndpoint.put('save', '/settings', {
    payload: Validated<SettingsInput>(),
    success: Validated<Settings>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('aiConfigRoots', '/ai-config-roots', {
    success: Validated<ObservedAiRoots>(),
  }),
) {}

const DefinitionId = { id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)) };
const Removed = Schema.Struct({ removed: Schema.Literal(true) });

/** Presets and directives; edits carry the version they were made from, so a newer one is never overwritten. */
export class DefinitionsGroup extends HttpApiGroup.make('definitions').add(
  HttpApiEndpoint.post('createPreset', '/presets', {
    payload: Validated<PresetInput>(),
    success: Validated<Preset>(),
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.patch('updatePreset', '/presets/:id', {
    params: DefinitionId,
    payload: Validated<{ value: PresetInput; expected: PresetInput }>(),
    success: Validated<Preset>(),
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.post('removePreset', '/presets/:id/remove', {
    params: DefinitionId,
    payload: Validated<{ expected?: PresetInput }>(),
    success: Removed,
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.post('createRule', '/rules', {
    payload: Validated<RuleInput>(),
    success: Validated<Rule>(),
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.patch('updateRule', '/rules/:id', {
    params: DefinitionId,
    payload: Validated<{ value: RuleInput; expected: RuleInput }>(),
    success: Validated<Rule>(),
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.get('previousRule', '/rules/:id/previous', {
    params: DefinitionId,
    success: Schema.Struct({
      previous: Schema.NullOr(Schema.Struct({ content: Schema.String, createdAt: Schema.String })),
    }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('removeRule', '/rules/:id/remove', {
    params: DefinitionId,
    payload: Validated<{ expected?: RuleInput }>(),
    success: Removed,
    error: [BadRequest, Conflict],
  }),
) {}

const SourceId = { id: RecordId };
const SourceSkill = Schema.Struct({ path: Schema.String, name: Schema.String });

/** Saved sources: adding, editing and removing them, and reading the Skills a GitHub source holds. */
export class SourcesGroup extends HttpApiGroup.make('sources').add(
  HttpApiEndpoint.post('preview', '/sources/preview', {
    payload: Validated<SourceInput>(),
    success: Validated<Source>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('add', '/sources', {
    payload: Validated<SourceInput>(),
    success: Validated<Source>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.patch('edit', '/sources/:id', {
    params: SourceId,
    payload: Validated<SourceEdit>(),
    success: Validated<Source>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.delete('remove', '/sources/:id', {
    params: SourceId,
    success: Removed,
    error: BadRequest,
  }),
  HttpApiEndpoint.get('index', '/sources/:id/index', {
    params: SourceId,
    success: Validated<SourceIndex | null>(),
  }),
  HttpApiEndpoint.post('check', '/sources/:id/check', {
    params: SourceId,
    success: Validated<Source>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('skills', '/sources/:id/skills', {
    params: SourceId,
    success: Schema.Array(SourceSkill),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('discover', '/discover', {
    payload: Schema.Struct({ query: Schema.String.check(Schema.isMaxLength(100)) }),
    success: Validated<Discovery>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('import', '/sources/:id/import', {
    params: SourceId,
    payload: Schema.Struct({ path: Schema.String.check(Schema.isMaxLength(4096)) }),
    success: Validated<Entry>(),
    error: BadRequest,
  }),
) {}

const EntryParams = { id: RecordId };

/** Library entries: reading and editing snapshots, their files, and adding custom or local Skills. */
export class EntriesGroup extends HttpApiGroup.make('entries').add(
  HttpApiEndpoint.get('detail', '/entries/:id', {
    params: EntryParams,
    success: Validated<EntryDetail>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('npmVersion', '/entries/:id/npm-version', {
    params: EntryParams,
    payload: Schema.Struct({ name: Schema.String.check(Schema.isMaxLength(214)) }),
    success: Schema.Struct({ latest: Schema.String }),
    error: BadRequest,
  }),
  HttpApiEndpoint.patch('edit', '/entries/:id', {
    params: EntryParams,
    payload: Validated<EntryEdit>(),
    success: Validated<EntryView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.delete('archive', '/entries/:id', {
    params: EntryParams,
    success: Schema.Struct({ archived: Schema.Literal(true) }),
    error: BadRequest,
  }),
  HttpApiEndpoint.delete('purge', '/entries/:id/purge', {
    params: EntryParams,
    success: Removed,
    error: BadRequest,
  }),
  HttpApiEndpoint.get('file', '/entries/:id/files/:index', {
    params: { id: RecordId, index: Schema.String.check(Schema.isPattern(/^\d{1,9}$/)) },
    success: Validated<EntryFile>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('writeFile', '/entries/:id/files', {
    params: EntryParams,
    payload: Validated<EntryFileWrite>(),
    success: Validated<Entry>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('removeFile', '/entries/:id/files/remove', {
    params: EntryParams,
    payload: Schema.Struct({ path: Schema.String.check(Schema.isMaxLength(4096)) }),
    success: Validated<Entry>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('createCustom', '/custom', {
    payload: Validated<CustomSkillInput>(),
    success: Validated<Entry>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('fork', '/fork', {
    payload: Validated<ForkInput>(),
    success: Validated<Entry>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('createMcp', '/mcp', {
    payload: Validated<McpEntryInput>(),
    success: Validated<Entry>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('importLocal', '/local-import', {
    payload: Schema.Struct({ path: Schema.String.check(Schema.isMaxLength(4096)) }),
    success: Validated<Entry>(),
    error: BadRequest,
  }),
) {}

const ProjectParams = { id: RecordId };
const PlanParams = { id: RecordId };

/**
 * Project setup: detection, reviewed plans and their writes, and the per-project and per-snapshot
 * approvals automatic additions need.
 */
export class SetupGroup extends HttpApiGroup.make('setup').add(
  HttpApiEndpoint.post('detect', '/detect', {
    payload: Validated<DetectInput>(),
    success: Validated<DetectResult>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('preparePlan', '/plans', {
    payload: Validated<SetupRequest>(),
    success: Validated<PlanView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('plan', '/plans/:id', {
    params: PlanParams,
    success: Validated<PlanView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('planChange', '/plans/:id/changes/:index', {
    params: { id: RecordId, index: Schema.String.check(Schema.isPattern(/^\d{1,9}$/)) },
    success: Validated<FilePreview>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('apply', '/plans/:id/apply', {
    params: PlanParams,
    success: Validated<PlanView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('rollback', '/plans/:id/rollback', {
    params: PlanParams,
    success: Validated<PlanView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('recover', '/plans/:id/recover', {
    params: PlanParams,
    success: Validated<PlanView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('projectCounts', '/project-counts', {
    success: Validated<ReturnType<typeof projectCounts>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('projectInventory', '/projects/:id/inventory', {
    params: ProjectParams,
    success: Validated<ReturnType<typeof projectInventory>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.patch('editProject', '/projects/:id', {
    params: ProjectParams,
    payload: Validated<ProjectEdit>(),
    success: Validated<Project>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('checkProject', '/projects/:id/check', {
    params: ProjectParams,
    payload: Validated<Record<string, never>>(),
    success: Validated<ProjectCheck>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.put('automation', '/automation/:id', {
    params: ProjectParams,
    payload: Schema.Struct({ enabled: Schema.Boolean }),
    success: Schema.Struct({ enabled: Schema.Boolean }),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('trust', '/trust/:id', {
    params: { id: RecordId },
    success: Schema.Struct({ approved: Schema.Literal(true), digest: Schema.String }),
    error: BadRequest,
  }),
  HttpApiEndpoint.delete('untrust', '/trust/:id', {
    params: { id: RecordId },
    success: Schema.Struct({ approved: Schema.Literal(false) }),
    error: BadRequest,
  }),
) {}

const DraftId = { id: RecordId };

/** Text drafts from the AI panels: start one, follow it, cancel it. */
export class AiDraftsGroup extends HttpApiGroup.make('aiDrafts').add(
  HttpApiEndpoint.get('runners', '/ai/runners', { success: Validated<AiRunnerOption[]>() }),
  HttpApiEndpoint.get('ollamaModels', '/ai/ollama-models', {
    success: Validated<OllamaModel[]>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('list', '/ai/drafts', { success: Validated<AiDraftView[]>() }),
  HttpApiEndpoint.get('get', '/ai/drafts/:id', {
    params: DraftId,
    success: Validated<AiDraftView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('start', '/ai/drafts', {
    payload: Validated<unknown>(),
    success: Validated<AiDraftView>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('cancel', '/ai/drafts/:id/cancel', {
    params: DraftId,
    success: Validated<AiDraftView>(),
    error: BadRequest,
  }),
) {}

const MachineAlias = Schema.String.check(Schema.isMaxLength(200));

/** Comparing and syncing with another machine over SSH; nothing runs there without a reviewed plan. */
export class MachinesGroup extends HttpApiGroup.make('machines').add(
  HttpApiEndpoint.get('hosts', '/machines', {
    success: Schema.Struct({ hosts: Schema.Array(Schema.String) }),
  }),
  HttpApiEndpoint.post('compare', '/machines/compare', {
    payload: Schema.Struct({ alias: MachineAlias }),
    success: Validated<MachineComparison>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('sync', '/machines/sync', {
    payload: Validated<MachineSyncInput>(),
    success: Validated<MachineSync>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('apply', '/machines/apply', {
    payload: Validated<{ alias: string; planIds: string[] }>(),
    success: Validated<MachineApply>(),
    error: BadRequest,
  }),
) {}

const DestinationParams = { id: RecordId };
const ReviewParams = { id: Schema.String.check(Schema.isMaxLength(64)) };

/**
 * Remote backups: destinations, reviewed uploads, restores and merges. Every write follows a
 * review the person saw.
 */
export class BackupsGroup extends HttpApiGroup.make('backups').add(
  HttpApiEndpoint.post('reviewLocal', '/backup-review', {
    success: Validated<BackupReview>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('destinations', '/backup-destinations', {
    success: Validated<Awaited<ReturnType<typeof backupDestinations>>>(),
  }),
  HttpApiEndpoint.post('saveDestination', '/backup-destinations', {
    payload: Validated<{ value: unknown; expected?: unknown }>(),
    success: Validated<Awaited<ReturnType<typeof saveDestination>>>(),
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.delete('removeDestination', '/backup-destinations/:id', {
    params: DestinationParams,
    payload: Validated<{ expected: unknown }>(),
    success: Removed,
    error: [BadRequest, Conflict],
  }),
  HttpApiEndpoint.post('testDestination', '/backup-destinations/:id/test', {
    params: DestinationParams,
    success: Validated<Awaited<ReturnType<typeof testDestination>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('reviewDestination', '/backup-destinations/:id/review', {
    params: DestinationParams,
    success: Validated<Awaited<ReturnType<typeof reviewDestination>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('history', '/backup-destinations/:id/history', {
    params: DestinationParams,
    payload: Validated<BackupHistoryInput>(),
    success: Validated<Awaited<ReturnType<typeof destinationHistory>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('reviewRestore', '/backup-destinations/:id/restore-review', {
    params: DestinationParams,
    payload: Validated<BackupRestoreReviewInput>(),
    success: Validated<Awaited<ReturnType<typeof reviewRestore>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('inspect', '/backup-destinations/:id/inspect', {
    params: DestinationParams,
    payload: Validated<BackupInspectInput>(),
    success: Validated<Awaited<ReturnType<typeof inspectChange>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('review', '/backup-reviews/:id', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof backupReview>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('sync', '/backup-reviews/:id/sync', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof syncReview>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.get('operations', '/backup-operations', {
    success: Validated<Awaited<ReturnType<typeof backupOperations>>>(),
  }),
  HttpApiEndpoint.get('operation', '/backup-operations/:id', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof backupOperation>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('retry', '/backup-operations/:id/retry', {
    params: ReviewParams,
    payload: Validated<{ acknowledgeFrozen: true }>(),
    success: Validated<Awaited<ReturnType<typeof retryOperation>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('status', '/backup-operations/:id/status', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof operationStatus>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('cancel', '/backup-operations/:id/cancel', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof cancelOperation>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('reviewMerge', '/backup-operations/:id/merge-review', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof reviewMerge>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('closePullRequest', '/backup-operations/:id/close-pr', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof closePullRequest>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('applyMerge', '/backup-merge-reviews/:id/apply', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof applyMerge>>>(),
    error: BadRequest,
  }),
  HttpApiEndpoint.post('applyRestore', '/backup-restore-reviews/:id/apply', {
    params: ReviewParams,
    success: Validated<Awaited<ReturnType<typeof applyRestore>>>(),
    error: BadRequest,
  }),
) {}

export class Api extends HttpApi.make('rigshelf')
  .add(SystemGroup)
  .add(ReportsGroup)
  .add(McpGroup)
  .add(AssetsGroup)
  .add(InboxGroup)
  .add(KitsGroup)
  .add(UpdatesGroup)
  .add(DocumentsGroup)
  .add(LinksGroup)
  .add(InstallGroup)
  .add(AiGroup)
  .add(ScanGroup)
  .add(SettingsGroup)
  .add(DefinitionsGroup)
  .add(SourcesGroup)
  .add(EntriesGroup)
  .add(SetupGroup)
  .add(AiDraftsGroup)
  .add(MachinesGroup)
  .add(BackupsGroup)
  .prefix('/api/v2') {}
