import { Schema } from 'effect';

/** Wire shapes shared by the server handlers and the web client; one definition per type. */

export const HealthKind = Schema.Literals([
  'redundant',
  'drift',
  'broken-link',
  'invalid-skill',
  'large-instructions',
]);
export type HealthKind = typeof HealthKind.Type;

export const SkillProblem = Schema.Literals(['folder-name', 'no-description', 'long-description']);
export type SkillProblem = typeof SkillProblem.Type;

export const HealthIssue = Schema.Struct({
  id: Schema.String,
  kind: HealthKind,
  level: Schema.Literals(['warn', 'info']),
  name: Schema.String,
  detail: Schema.String,
  paths: Schema.Array(Schema.String),
  projectId: Schema.optional(Schema.String),
  /** Values the interface uses to word `detail` in the reader's language. */
  facts: Schema.optional(
    Schema.Struct({
      copies: Schema.optional(Schema.Number),
      bytes: Schema.optional(Schema.Number),
      problems: Schema.optional(Schema.Array(SkillProblem)),
    }),
  ),
});
export type HealthIssue = typeof HealthIssue.Type;

export const McpTransport = Schema.Literals(['stdio', 'http', 'sse']);

/** What a test would start or contact, shown to the reader before anything runs. */
export const McpTarget = Schema.Struct({
  transport: McpTransport,
  /** The command line or URL, with secret-looking text masked. */
  display: Schema.String,
  /** True when masking hid part of what will run. */
  masked: Schema.Boolean,
  /** Environment variables the server receives, by name only. */
  references: Schema.Array(Schema.String),
  /** Binds a confirmation to this exact definition. */
  digest: Schema.String,
});
export type McpTarget = typeof McpTarget.Type;

export const McpProbe = Schema.Struct({
  ok: Schema.Boolean,
  server: Schema.optional(
    Schema.Struct({
      name: Schema.optional(Schema.String),
      version: Schema.optional(Schema.String),
    }),
  ),
  tools: Schema.Array(
    Schema.Struct({ name: Schema.String, description: Schema.optional(Schema.String) }),
  ),
  missing: Schema.Array(Schema.String),
  error: Schema.optional(Schema.String),
  elapsedMs: Schema.Number,
});
export type McpProbe = typeof McpProbe.Type;

export const ReportAction = Schema.Literals(['added', 'updated', 'removed', 'changed']);

export const ReportInput = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  action: Schema.optional(ReportAction),
  kind: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  name: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  agent: Schema.optional(Schema.String.check(Schema.isMaxLength(60))),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(1000))),
});
export type ReportInput = typeof ReportInput.Type;

export const Report = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  action: Schema.String,
  kind: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.String),
  createdAt: Schema.String,
});
export type Report = typeof Report.Type;

export const Shelf = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  platforms: Schema.Array(Schema.String),
  topics: Schema.Array(Schema.String),
});
export type Shelf = typeof Shelf.Type;
