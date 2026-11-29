import { Schema } from 'effect';
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api';
import {
  AddLinks,
  AddResult,
  ApplyUpdates,
  AssetPage,
  AssetQueryParams,
  AssetSummary,
  ChangeSet,
  CheckSummary,
  CheckUpdates,
  CopyDocument,
  DocumentBackup,
  DocumentContent,
  HealthIssue,
  InstallResult,
  InstallSkill,
  KitCreate,
  KitItem,
  KitPin,
  KitSummary,
  McpProbe,
  McpTarget,
  PolicyPatch,
  Report,
  ReportInput,
  Resolution,
  ResolveInput,
  RestoreDocument,
  SaveDocument,
  Shelf,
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

const EntryId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

export class SystemGroup extends HttpApiGroup.make('system').add(
  HttpApiEndpoint.get('health', '/health', { success: Schema.Array(HealthIssue) }),
  HttpApiEndpoint.get('shelves', '/shelves', { success: Schema.Array(Shelf) }),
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
  .prefix('/api/v2') {}
