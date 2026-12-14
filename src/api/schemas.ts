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
  /** A redundant copy that the next plan can remove: a real folder no other agent folder links to. */
  removable: Schema.optional(Schema.Boolean),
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

/** The running version; `latest` and its update command only when a newer release exists. */
export const Release = Schema.Struct({
  version: Schema.String,
  latest: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
});

/** An agent CLI and whether it has Rigshelf; `manual` agents are connected by hand. */
export const AgentIntegration = Schema.Struct({
  agent: Schema.String,
  label: Schema.String,
  provides: Schema.String,
  state: Schema.Literals(['connected', 'incomplete', 'missing', 'unknown', 'no-cli', 'manual']),
  managed: Schema.Boolean,
  command: Schema.String,
});
export type AgentIntegration = typeof AgentIntegration.Type;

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
  familyId: Schema.optional(Schema.String),
  providers: Schema.optional(Schema.Array(Schema.String)),
  revisionLabel: Schema.optional(Schema.String),
  digest: Schema.optional(Schema.String),
  sourceNames: Schema.optional(Schema.Array(Schema.String)),
  places: Schema.optional(
    Schema.Array(
      Schema.Struct({
        projectId: Schema.NullOr(Schema.String),
        provider: Schema.String,
        path: Schema.String,
      }),
    ),
  ),
  state: Schema.optional(InstallState),
});
export type AssetSummary = typeof AssetSummary.Type;

export const AssetPage = Schema.Struct({
  items: Schema.Array(AssetSummary),
  total: Schema.Number,
  offset: Schema.Number,
  limit: Schema.Number,
  clients: Schema.optional(Schema.Array(Schema.String)),
  sources: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        count: Schema.Number,
      }),
    ),
  ),
  counts: Schema.Struct({
    kinds: Schema.Record(Schema.String, Schema.Number),
    shelves: Schema.Record(Schema.String, Schema.Number),
  }),
});
export type AssetPage = typeof AssetPage.Type;

const Flag = Schema.Literals(['true', 'false']);
export const AssetQueryParams = Schema.Struct({
  view: Schema.optional(Schema.Literals(['families', 'members'])),
  family: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  source: Schema.optional(Schema.String.check(Schema.isMaxLength(4096))),
  kind: Schema.optional(Schema.Literals(['all', ...assetKinds])),
  shelf: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  q: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  project: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  provider: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  scope: Schema.optional(Schema.Literals(['all', 'library', 'global', 'project'])),
  state: Schema.optional(Schema.Literals(['all', 'current', 'update', 'edited', 'unknown'])),
  archived: Schema.optional(Flag),
  bundled: Schema.optional(Flag),
  kitEligible: Schema.optional(Flag),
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
  restore: Schema.optional(Schema.Array(Text(150)).check(Schema.isMaxLength(100))),
});
export const KitCreate = Schema.Struct({
  name: Text(100).check(Schema.isMinLength(1)),
  description: Schema.optional(Text(1000)),
  parentId: Schema.optional(Schema.NullOr(Text(100))),
  stacks: Schema.optional(Schema.Array(Text(64)).check(Schema.isMaxLength(50))),
});

export const EntryKind = Schema.Literals(['skill', 'mcp', 'plugin', 'resource']);

export const InstallStatus = Schema.Struct({
  path: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  provider: Schema.String,
  scope: Schema.Literals(['project', 'global']),
  entryId: Schema.String,
  digest: Schema.String,
  revision: Schema.optional(Schema.String),
  /** Resolved Skill folder. Multiple observed client paths may open the same folder. */
  folder: Schema.optional(Schema.String),
  conflicting: Schema.optional(Schema.Boolean),
  state: InstallState,
});
export type InstallStatus = typeof InstallStatus.Type;

export const UpdateGroup = Schema.Struct({
  /** `kind:sourceId:name` for an upstream family, `kind::name` when no single family fits. */
  key: Schema.String,
  kind: EntryKind,
  name: Schema.String,
  latestId: Schema.String,
  latestRevision: Schema.optional(Schema.String),
  latestUpdatedAt: Schema.String,
  source: Schema.optional(
    Schema.Struct({ id: Schema.String, name: Schema.String, url: Schema.String }),
  ),
  installs: Schema.Array(InstallStatus),
});
export type UpdateGroup = typeof UpdateGroup.Type;

export const UpdatePolicy = Schema.Struct({
  id: Schema.Literal('main'),
  /** 'ask' shows updates; 'auto' applies them after each check, never over local edits. */
  mode: Schema.Literals(['ask', 'auto']),
  /** Hours between background upstream checks; 0 turns background checks off. */
  checkEveryHours: Schema.Number,
  /** Source-qualified group keys that update silently even when mode is 'ask'. */
  autoKeys: Schema.Array(Schema.String),
  lastCheckAt: Schema.optional(Schema.String),
});
export type UpdatePolicy = typeof UpdatePolicy.Type;

export const CheckSummary = Schema.Struct({
  at: Schema.String,
  sources: Schema.Number,
  imported: Schema.Number,
  unchanged: Schema.Number,
  failed: Schema.Array(
    Schema.Struct({
      source: Schema.String,
      error: Schema.String,
      /** Skill folder name when one item failed rather than the whole source. */
      item: Schema.optional(Schema.String),
      sourceId: Schema.optional(Schema.String),
      /** `skill` when one Skill failed and the source itself was reached. */
      scope: Schema.optional(Schema.Literals(['source', 'skill'])),
    }),
  ),
  applied: Schema.Number,
  /** Receipt of the updates the `auto` policy applied, for undo. */
  appliedReceipt: Schema.optional(Schema.String),
  /** Copies the `auto` policy could not update. */
  applyFailed: Schema.optional(
    Schema.Array(Schema.Struct({ path: Schema.String, error: Schema.String })),
  ),
});
export type CheckSummary = typeof CheckSummary.Type;

export const UpdateList = Schema.Struct({
  groups: Schema.Array(Schema.Struct({ ...UpdateGroup.fields, state: InstallState })),
  counts: Schema.Struct({ update: Schema.Number, edited: Schema.Number, current: Schema.Number }),
  policy: UpdatePolicy,
  lastCheck: Schema.optional(CheckSummary),
});
export type UpdateList = typeof UpdateList.Type;

export const FileChange = Schema.Struct({
  file: Schema.String,
  /** Hash of the replaced bytes; null when the file did not exist. */
  beforeHash: Schema.NullOr(Schema.String),
  afterHash: Schema.NullOr(Schema.String),
  /** Kept only when the replaced bytes are not in the previous Snapshot (a forced local edit). */
  preimage: Schema.optional(Schema.String),
});
export type FileChange = typeof FileChange.Type;

export const UpdateReceipt = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.String,
  items: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      directoryIdentity: Schema.optional(Schema.String),
      entryBefore: Schema.String,
      entryAfter: Schema.String,
      changes: Schema.Array(FileChange),
      /** The project's `skills-lock.json` before its entry for this Skill was brought up to date. */
      lockBefore: Schema.optional(
        Schema.Struct({
          path: Schema.String,
          text: Schema.String,
          afterHash: Schema.optional(Schema.String),
        }),
      ),
    }),
  ),
  /** Copies that could not be updated; the others in the batch are kept and can be undone. */
  failed: Schema.optional(
    Schema.Array(Schema.Struct({ path: Schema.String, error: Schema.String })),
  ),
  undone: Schema.optional(Schema.Boolean),
});
export type UpdateReceipt = typeof UpdateReceipt.Type;

export const DiffHunk = Schema.Struct({
  beforeStart: Schema.Number,
  beforeLines: Schema.Number,
  afterStart: Schema.Number,
  afterLines: Schema.Number,
  lines: Schema.Array(
    Schema.Struct({
      _tag: Schema.Literals(['Equal', 'Delete', 'Insert']),
      text: Schema.String,
      ranges: Schema.optional(Schema.Array(Schema.Tuple([Schema.Number, Schema.Number]))),
    }),
  ),
});

export const ReviewedUpdate = Schema.Struct({
  installedId: Text(300),
  latestId: Text(300),
  sourceKey: Text(1000),
  folder: Text(4096),
  directoryIdentity: Text(200),
});
export const UpdateDiff = Schema.Struct({
  ...ReviewedUpdate.fields,
  path: Schema.String,
  name: Schema.String,
  state: InstallState,
  files: Schema.Array(
    Schema.Struct({
      file: Schema.String,
      status: Schema.Literals(['added', 'changed', 'removed', 'same']),
    }),
  ),
  hunks: Schema.Array(DiffHunk),
});
export type UpdateDiff = typeof UpdateDiff.Type;

export const ApplyUpdates = Schema.Struct({
  paths: Schema.Array(Text(4096)).check(Schema.isMaxLength(500)),
  force: Schema.optional(Schema.Boolean),
  reviewed: Schema.optional(ReviewedUpdate),
});
export const CheckUpdates = Schema.Struct({ sourceIds: Schema.optional(Schema.Array(Text(200))) });
export const UndoUpdate = Schema.Struct({ receiptId: Text(100) });
export const PolicyPatch = Schema.Struct({
  mode: Schema.optional(Schema.Literals(['ask', 'auto'])),
  checkEveryHours: Schema.optional(Schema.Number),
  autoKeys: Schema.optional(Schema.Array(Text(300))),
});

export const DocumentContent = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  content: Schema.String,
  digest: Schema.String,
  redacted: Schema.Boolean,
  editable: Schema.Boolean,
  kind: Schema.String,
  provider: Schema.String,
  scope: Schema.String,
});
export type DocumentContent = typeof DocumentContent.Type;

export const DocumentBackup = Schema.Struct({
  id: Schema.String,
  assetId: Schema.String,
  path: Schema.String,
  content: Schema.String,
  digest: Schema.String,
  createdAt: Schema.String,
});
export type DocumentBackup = typeof DocumentBackup.Type;

export const SaveDocument = Schema.Struct({
  id: Text(4096),
  content: Schema.String,
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export const CopyDocument = Schema.Struct({
  id: Text(4096),
  projectId: Text(200),
  overwrite: Schema.optional(Schema.Boolean),
});
export const RestoreDocument = Schema.Struct({ backupId: Text(100) });

const Repo = Text(201).check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/));

export const Candidate = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('repo'),
    id: Text(4000),
    repo: Repo,
    skills: Schema.Array(Text(100)).check(Schema.isMaxLength(60)),
    label: Text(4000),
    reason: Text(2000),
    known: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal('mcp'),
    id: Text(400),
    name: Text(64),
    label: Text(400),
    reason: Text(2000),
    mcp: Schema.Record(Schema.String, Schema.Unknown),
    known: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal('reference'),
    id: Text(4200),
    url: Text(4096),
    label: Text(4096),
    reason: Text(2000),
    known: Schema.Boolean,
  }),
]);
export type Candidate = typeof Candidate.Type;

export const Resolution = Schema.Struct({
  input: Schema.String,
  candidates: Schema.Array(Candidate),
  note: Schema.optional(Schema.String),
});
export type Resolution = typeof Resolution.Type;

export const AddResult = Schema.Struct({
  added: Schema.Array(Schema.Struct({ label: Schema.String, skills: Schema.Number })),
  failed: Schema.Array(Schema.Struct({ label: Schema.String, error: Schema.String })),
});
export type AddResult = typeof AddResult.Type;

export const ResolveInput = Schema.Struct({ input: Text(40_000) });
export const AddLinks = Schema.Struct({
  candidates: Schema.Array(Candidate).check(Schema.isMaxLength(120)),
  importAll: Schema.optional(Schema.Boolean),
});

export const InstallTarget = Schema.Struct({
  scope: Schema.Literals(['project', 'global']),
  projectId: Schema.optional(Text(200)),
  agents: Schema.Array(Text(40)).check(Schema.isMaxLength(8)),
});
export type InstallTarget = typeof InstallTarget.Type;

export const InstallSkill = Schema.Struct({
  entryId: Text(200),
  target: InstallTarget,
  overwrite: Schema.optional(Schema.Boolean),
});

export const InstallResult = Schema.Struct({
  written: Schema.Array(Schema.String),
  unchanged: Schema.Array(Schema.String),
  conflicts: Schema.Array(Schema.String),
});
export type InstallResult = typeof InstallResult.Type;

export const ProviderDefinition = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(['cli', 'api']),
  /** CLI executable name. */
  command: Schema.optional(Schema.String),
  /** OpenAI-compatible base URL for API providers (Anthropic uses its own client). */
  baseUrl: Schema.optional(Schema.String),
  /** Keychain entry holding the API key; undefined when no key is needed. */
  secret: Schema.optional(Schema.String),
  /** Suggested models shown before a live list loads, cheapest first. */
  suggested: Schema.Array(Schema.String),
  /** A one-line note shown next to the provider. */
  note: Schema.String,
});
export type ProviderDefinition = typeof ProviderDefinition.Type;

export const ProviderStatus = Schema.Struct({
  ...ProviderDefinition.fields,
  available: Schema.Boolean,
  reason: Schema.optional(Schema.String),
  /** Started through `aims` so the active AIMS account is used. */
  via: Schema.optional(Schema.Literal('aims')),
});
export type ProviderStatus = typeof ProviderStatus.Type;

export const TaskChoice = Schema.Struct({ provider: Text(60), model: Text(200) });
export type TaskChoice = typeof TaskChoice.Type;
export const TaskChoices = Schema.Struct({
  chat: Schema.optional(TaskChoice),
  fix: Schema.optional(TaskChoice),
  create: Schema.optional(TaskChoice),
  analyze: Schema.optional(TaskChoice),
});
export const AiPreferences = Schema.Struct({ id: Schema.Literal('main'), tasks: TaskChoices });
export type AiPreferences = typeof AiPreferences.Type;

export const SecretStatus = Schema.Literals(['keychain', 'environment', 'missing']);

export const ProvidersView = Schema.Struct({
  providers: Schema.Array(ProviderStatus),
  preferences: AiPreferences,
  keys: Schema.Record(Schema.String, SecretStatus),
});

export const ChatMessage = Schema.Struct({
  role: Schema.Literals(['user', 'assistant']),
  content: Schema.String,
});

export const Conversation = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  projectId: Schema.optional(Schema.String),
  attached: Schema.Array(Schema.String),
  messages: Schema.Array(
    Schema.Struct({
      ...ChatMessage.fields,
      at: Schema.String,
      reviewRuleId: Schema.optional(Schema.String),
    }),
  ),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Conversation = typeof Conversation.Type;

export const EmbeddingChoice = Schema.Struct({
  id: Schema.Literal('main'),
  provider: Schema.String,
  model: Schema.String,
});
export type EmbeddingChoice = typeof EmbeddingChoice.Type;
export const EmbeddingStatus = Schema.Struct({
  choice: Schema.optional(EmbeddingChoice),
  indexed: Schema.Number,
  total: Schema.Number,
});
export type EmbeddingStatus = typeof EmbeddingStatus.Type;

export const FixInput = Schema.Struct({
  text: Text(200_000),
  instruction: Schema.optional(Text(2000)),
  kind: Schema.optional(Text(40)),
});
export const KeyInput = Schema.Struct({ name: Text(80), value: Schema.optional(Text(4000)) });
export const ApplyEdit = Schema.Struct({
  target: Text(4096),
  content: Text(600_000),
  revision: Text(128),
});
export const CreateSkill = Schema.Struct({
  name: Text(64),
  description: Text(1024),
  body: Text(512 * 1024),
  tags: Schema.optional(Schema.Array(Text(64))),
  install: Schema.optional(InstallTarget),
});
export const CreateMcp = Schema.Struct({
  name: Text(64),
  description: Schema.optional(Text(1024)),
  definition: Schema.Record(Schema.String, Schema.Unknown),
});
export const CreatePlugin = Schema.Struct({
  name: Text(64),
  description: Schema.optional(Text(1024)),
  skills: Schema.Array(Text(64)).check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  projectId: Text(200),
});
export const EmbeddingChoiceInput = Schema.Struct({ provider: Text(40), model: Text(200) });
export const ChatInput = Schema.Struct({
  conversationId: Schema.optional(Text(100)),
  provider: Schema.optional(Text(60)),
  model: Schema.optional(Text(200)),
  message: Text(20_000),
  reviewRuleId: Schema.optional(Text(100)),
  attached: Schema.optional(Schema.Array(Text(4096)).check(Schema.isMaxLength(8))),
  projectId: Schema.optional(Text(200)),
});

export const ScanResult = Schema.Struct({
  projects: Schema.Number,
  skills: Schema.Number,
  mcps: Schema.Number,
  plugins: Schema.Number,
  skipped: Schema.Array(Schema.String),
  completedAt: Schema.String,
});
export type ScanResult = typeof ScanResult.Type;

export const ScanProgress = Schema.Struct({
  state: Schema.Literals(['idle', 'running', 'complete', 'error']),
  message: Schema.String,
  scanned: Schema.Number,
  result: Schema.optional(ScanResult),
});
export type ScanProgress = typeof ScanProgress.Type;

export const ScanCheckpoint = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.String,
  projects: Schema.Number,
  installations: Schema.Number,
});
