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

export const assetKinds = [
  'skill',
  'mcp',
  'plugin',
  'agent',
  'command',
  'hook',
  'rule',
  'instruction',
  'memory',
  'config',
  'resource',
] as const;
export const AssetKind = Schema.Literals(assetKinds);
export type AssetKind = typeof AssetKind.Type;
export const AssetScope = Schema.Literals(['library', 'global', 'project']);
export type AssetScope = typeof AssetScope.Type;
export const InstallState = Schema.Literals(['current', 'update', 'edited', 'unknown']);
export type InstallState = typeof InstallState.Type;

export const AssetSource = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  url: Schema.optional(Schema.String),
  type: Schema.String,
});
export type AssetSource = typeof AssetSource.Type;

export const AssetSummary = Schema.Struct({
  id: Schema.String,
  kind: AssetKind,
  name: Schema.String,
  description: Schema.String,
  shelves: Schema.Array(Schema.String),
  technologies: Schema.Array(Schema.String),
  source: Schema.optional(AssetSource),
  scope: AssetScope,
  provider: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
  projectIds: Schema.Array(Schema.String),
  installCount: Schema.Number,
  versionCount: Schema.Number,
  entryId: Schema.optional(Schema.String),
  documentId: Schema.optional(Schema.String),
  ruleId: Schema.optional(Schema.String),
  custom: Schema.Boolean,
  archived: Schema.Boolean,
  flagged: Schema.Boolean,
  /** A file shipped inside a Plugin package rather than authored on its own. */
  bundled: Schema.Boolean,
  updatedAt: Schema.optional(Schema.String),
  /** Changes only when what is installed changes, not when new upstream revisions are saved. */
  installSignature: Schema.optional(Schema.String),
  state: Schema.optional(InstallState),
});
export type AssetSummary = typeof AssetSummary.Type;

export const AssetPage = Schema.Struct({
  items: Schema.Array(AssetSummary),
  total: Schema.Number,
  offset: Schema.Number,
  limit: Schema.Number,
  counts: Schema.Struct({
    kinds: Schema.Record(Schema.String, Schema.Number),
    shelves: Schema.Record(Schema.String, Schema.Number),
  }),
});
export type AssetPage = typeof AssetPage.Type;

const Flag = Schema.Literals(['true', 'false']);
export const AssetQueryParams = Schema.Struct({
  kind: Schema.optional(Schema.Literals(['all', ...assetKinds])),
  shelf: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  q: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  project: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  provider: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  scope: Schema.optional(Schema.Literals(['all', 'library', 'global', 'project'])),
  state: Schema.optional(Schema.Literals(['all', 'current', 'update', 'edited', 'unknown'])),
  archived: Schema.optional(Flag),
  bundled: Schema.optional(Flag),
  offset: Schema.optional(Schema.NumberFromString),
  limit: Schema.optional(Schema.NumberFromString),
});

export const ChangeSet = Schema.Struct({
  since: Schema.String,
  added: Schema.Array(AssetSummary),
  changed: Schema.Array(AssetSummary),
  removed: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, kind: AssetKind })),
  counts: Schema.Struct({ added: Schema.Number, changed: Schema.Number, removed: Schema.Number }),
});
export type ChangeSet = typeof ChangeSet.Type;

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

export const KitSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  parentName: Schema.optional(Schema.String),
  shelf: Schema.String,
  stacks: Schema.Array(Schema.String),
  pinned: Schema.Number,
  rules: Schema.Number,
});
export type KitSummary = typeof KitSummary.Type;

export const KitItem = Schema.Struct({
  entryId: Schema.String,
  name: Schema.String,
  kind: Schema.String,
  description: Schema.String,
  pinned: Schema.Boolean,
  inherited: Schema.Boolean,
  reasons: Schema.Array(Schema.String),
});
export type KitItem = typeof KitItem.Type;

export const KitPin = Schema.Struct({
  id: Text(100),
  add: Schema.optional(Schema.Array(Text(150)).check(Schema.isMaxLength(100))),
  remove: Schema.optional(Schema.Array(Text(150)).check(Schema.isMaxLength(100))),
});
export const KitCreate = Schema.Struct({
  name: Text(100).check(Schema.isMinLength(1)),
  description: Schema.optional(Text(1000)),
  parentId: Schema.optional(Schema.NullOr(Text(100))),
  stacks: Schema.optional(Schema.Array(Text(64)).check(Schema.isMaxLength(50))),
});
