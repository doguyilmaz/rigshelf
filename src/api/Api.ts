import { Schema } from 'effect';
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api';
import { HealthIssue, McpProbe, McpTarget, Report, ReportInput, Shelf } from './schemas';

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

export class Api extends HttpApi.make('rigshelf')
  .add(SystemGroup)
  .add(ReportsGroup)
  .add(McpGroup)
  .prefix('/api/v2') {}
