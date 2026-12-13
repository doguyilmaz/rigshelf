import { Effect, Layer } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import { ZodError } from 'zod';
import { Api, BadRequest, Conflict, NotFound } from '../api/Api';
import {
  aiDraft,
  aiDraftView,
  aiProviders,
  cancelAiDraft,
  listAiDrafts,
  startAiDraft,
} from '../core/ai-assistance';
import { observedAiRoots } from '../core/ai-config-roots';
import {
  applyMerge,
  applyRestore,
  backupDestinations,
  backupOperation,
  backupOperations,
  backupReview,
  cancelOperation,
  closePullRequest,
  destinationHistory,
  inspectChange,
  operationStatus,
  removeDestination,
  retryOperation,
  reviewDestination,
  reviewMerge,
  reviewRestore,
  saveDestination,
  syncReview,
  testDestination,
} from '../core/backup-commands';
import { reviewBackup } from '../core/backup-review';
import { connection } from '../core/connection';
import {
  DefinitionConflict,
  previousRuleText,
  removePreset,
  removeRule,
  savePreset,
  saveRule,
  updatePreset,
  updateRule,
} from '../core/definitions';
import { discoverSkills } from '../core/discovery';
import { documentPlan, projectDocument } from '../core/documents';
import {
  archiveEntry,
  createCustom,
  createMcpEntry,
  editEntry,
  entryDetail,
  entryFile,
  forkEntry,
  importLocalSkill,
  purgeEntry,
  removeEntryFile,
  trustEntry,
  untrustEntry,
  writeEntryFile,
} from '../core/entries';
import { connectAgent, integrationStatuses } from '../core/integrations';
import { inventoryHistory, readInventoryBaseline } from '../core/inventory-baselines';
import { applyOnMachine, compareMachine, machineHosts, syncMachine } from '../core/machine-routes';
import { type DocumentLocation, SettingsSchema } from '../core/model';
import { checkPublishedVersion } from '../core/npm-release';
import {
  checkProjectNow,
  detectSetup,
  editProject,
  planChange,
  planDetail,
  preparePlan,
  recoverPlanView,
  runPlan,
  setAutomation,
} from '../core/project-setup';
import { inventoryScan, scanSingleProject } from '../core/scan-lifecycle';
import { scanProgress } from '../core/scanner';
import { installChannel, updateCommand } from '../core/self-update';
import {
  addSource,
  editSource,
  previewSource,
  removeSource,
  sourceIndex,
} from '../core/source-library';
import { checkSource, discoverSourceSkills, importUpstreamSkill } from '../core/upstream';
import { checkVersion, updateReminder } from '../core/version-check';
import { projectInventory } from '../core/workbench-state';
import { getOllamaModels } from '../platform/ollama-models';
import { VERSION } from '../version';
import { Assets } from './Assets';
import { AiProviders } from './ai/AiProviders';
import { Assistant } from './ai/Assistant';
import { DraftDriver } from './ai/DraftDriver';
import { Embeddings } from './ai/Embeddings';
import { BackupTransport } from './BackupTransport';
import { Catalog } from './Catalog';
import { ChangeFeed } from './ChangeFeed';
import { Documents } from './Documents';
import { setupHealth } from './health';
import { Installer } from './Installer';
import { Kits } from './Kits';
import { type Candidate as LinkCandidate, LinkResolver } from './LinkResolver';
import { MachineAccess } from './MachineAccess';
import { mcpTarget, probeMcp } from './mcp-probe';
import { recentReports, recordReport } from './reports';
import { isSecretName, Secrets, secretNames } from './Secrets';
import { shelves } from './shelves';
import { Updates } from './Updates';

const SystemHandlers = HttpApiBuilder.group(
  Api,
  'system',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    return handlers.handleAll({
      health: () =>
        Effect.promise(() =>
          setupHealth({
            entries: store.entries(true),
            installations: store.installations(),
            projects: store.projects(),
            globalFiles:
              store.get<{ files: DocumentLocation[] }>('global-ai-inventory', 'main')?.files ?? [],
          }),
        ),
      shelves: () => Effect.succeed(shelves),
      release: () =>
        Effect.promise(async () => {
          await checkVersion(store.directory);
          const latest = await updateReminder(store.directory);
          return latest
            ? { version: VERSION, latest, command: updateCommand(await installChannel()) }
            : { version: VERSION };
        }),
      integrations: () => Effect.promise(() => integrationStatuses(store)),
      connectAgent: ({ payload }) => attempt(() => connectAgent(store, payload.agent)),
    });
  }),
);

const ReportsHandlers = HttpApiBuilder.group(
  Api,
  'reports',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    return handlers.handleAll({
      list: () => Effect.sync(() => recentReports(store)),
      record: ({ payload }) =>
        Effect.try({
          try: () => recordReport(store, payload),
          catch: () => new BadRequest({ error: 'A report needs at least a path.' }),
        }),
    });
  }),
);

const McpHandlers = HttpApiBuilder.group(
  Api,
  'mcp',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    const definition = (id: string) => {
      const mcp = store.entry(id)?.mcp;
      return mcp
        ? Effect.succeed(mcp)
        : Effect.fail(new BadRequest({ error: 'Choose an MCP server from the library.' }));
    };
    return handlers.handleAll({
      target: ({ payload }) => Effect.map(definition(payload.id), mcpTarget),
      connection: ({ payload }) => attempt(() => connection(payload)),
      test: Effect.fn(function* ({ payload }) {
        const mcp = yield* definition(payload.id);
        if (mcpTarget(mcp).digest !== payload.digest)
          return yield* new Conflict({
            error: 'The definition changed since you reviewed it. Review it again.',
          });
        return yield* Effect.promise(() => probeMcp(mcp));
      }),
    });
  }),
);

const AssetsHandlers = HttpApiBuilder.group(
  Api,
  'assets',
  Effect.fn(function* (handlers) {
    const assets = yield* Assets;
    const documents = yield* Documents;
    return handlers.handleAll({
      list: Effect.fn(function* ({ query }) {
        const page = yield* assets.query({
          ...query,
          archived: query.archived === 'true',
          bundled: query.bundled === 'true',
          kitEligible: query.kitEligible === 'true',
        });
        if (query.view !== 'members') return page;
        const items = yield* Effect.forEach(
          page.items,
          (item) =>
            item.documentId
              ? documents.digest(item.id).pipe(
                  Effect.map((digest) => ({ ...item, digest })),
                  Effect.catch(() => Effect.succeed(item)),
                )
              : Effect.succeed(item),
          { concurrency: 4 },
        );
        return { ...page, items };
      }),
      get: Effect.fn(function* ({ query }) {
        const asset = yield* assets.get(query.id);
        if (!asset) return yield* new NotFound({ error: 'Asset not found.' });
        return asset;
      }),
    });
  }),
);

const InboxHandlers = HttpApiBuilder.group(
  Api,
  'inbox',
  Effect.fn(function* (handlers) {
    const feed = yield* ChangeFeed;
    return handlers.handleAll({
      changes: () => feed.changes(),
      seen: () => Effect.as(feed.markSeen(), { ok: true }),
    });
  }),
);

/** Service failures carry a message the reader can act on; they become a 400. */
const asBadRequest = Effect.mapError(
  (error: { message: string }) => new BadRequest({ error: error.message }),
);

const KitsHandlers = HttpApiBuilder.group(
  Api,
  'kits',
  Effect.fn(function* (handlers) {
    const kits = yield* Kits;
    return handlers.handleAll({
      list: () => kits.list(),
      items: ({ query }) => kits.items(query.id).pipe(asBadRequest),
      unmatched: ({ query }) => kits.unmatched(query.id).pipe(asBadRequest),
      pin: ({ payload }) =>
        kits
          .pin(
            payload.id,
            [...(payload.add ?? [])],
            [...(payload.remove ?? [])],
            [...(payload.restore ?? [])],
          )
          .pipe(asBadRequest),
      create: ({ payload }) =>
        kits
          .create({
            name: payload.name,
            description: payload.description ?? '',
            parentId: payload.parentId ?? null,
            stacks: [...(payload.stacks ?? [])],
          })
          .pipe(asBadRequest),
    });
  }),
);

const UpdatesHandlers = HttpApiBuilder.group(
  Api,
  'updates',
  Effect.fn(function* (handlers) {
    const updates = yield* Updates;
    return handlers.handleAll({
      list: ({ query }) => updates.list(query.project),
      check: ({ payload }) => updates.check(payload.sourceIds ? [...payload.sourceIds] : undefined),
      diff: ({ query }) => updates.diff(query.path).pipe(asBadRequest),
      apply: ({ payload }) =>
        updates
          .apply([...payload.paths], { force: payload.force, reviewed: payload.reviewed })
          .pipe(asBadRequest),
      undo: ({ payload }) => updates.undo(payload.receiptId).pipe(asBadRequest),
      policy: () => updates.policy(),
      setPolicy: ({ payload }) =>
        updates.setPolicy({
          ...payload,
          autoKeys: payload.autoKeys ? [...payload.autoKeys] : undefined,
        }),
    });
  }),
);

const DocumentsHandlers = HttpApiBuilder.group(
  Api,
  'documents',
  Effect.fn(function* (handlers) {
    const documents = yield* Documents;
    const { store } = yield* Catalog;
    return handlers.handleAll({
      read: ({ query }) => documents.read(query.id).pipe(asBadRequest),
      save: ({ payload }) =>
        documents.save(payload.id, payload.content, payload.digest).pipe(asBadRequest),
      backups: ({ query }) => documents.backups(query.id),
      copy: ({ payload }) =>
        documents
          .copyToProject(payload.id, payload.projectId, payload.overwrite ?? false)
          .pipe(asBadRequest),
      restore: ({ payload }) => documents.restore(payload.backupId).pipe(asBadRequest),
      projectDocument: ({ payload }) => attempt(() => projectDocument(store, payload)),
      plan: ({ payload }) => attempt(() => documentPlan(store, payload)),
    });
  }),
);

const LinksHandlers = HttpApiBuilder.group(
  Api,
  'links',
  Effect.fn(function* (handlers) {
    const links = yield* LinkResolver;
    return handlers.handleAll({
      resolve: ({ payload }) => links.resolve(payload.input).pipe(asBadRequest),
      add: ({ payload }) =>
        links.add(payload.candidates as unknown as LinkCandidate[], payload.importAll ?? true),
    });
  }),
);

const InstallHandlers = HttpApiBuilder.group(
  Api,
  'install',
  Effect.fn(function* (handlers) {
    const installer = yield* Installer;
    return handlers.handleAll({
      skill: ({ payload }) =>
        installer
          .installSkill(
            payload.entryId,
            { ...payload.target, agents: [...payload.target.agents] },
            { overwrite: payload.overwrite },
          )
          .pipe(asBadRequest),
    });
  }),
);

const AiHandlers = HttpApiBuilder.group(
  Api,
  'ai',
  Effect.fn(function* (handlers) {
    const ai = yield* AiProviders;
    const assistant = yield* Assistant;
    const installer = yield* Installer;
    const secrets = yield* Secrets;
    const embeddings = yield* Embeddings;
    return handlers.handleAll({
      providers: Effect.fn(function* () {
        const keys: Record<string, 'keychain' | 'environment' | 'missing'> = {};
        for (const name of secretNames) keys[name] = yield* secrets.status(name);
        return { providers: yield* ai.list(), preferences: yield* ai.preferences(), keys };
      }),
      models: ({ query }) => ai.models(query.provider).pipe(asBadRequest),
      preferences: ({ payload }) => ai.setPreferences(payload.tasks),
      key: Effect.fn(function* ({ payload }) {
        if (!isSecretName(payload.name))
          return yield* new BadRequest({ error: 'Unknown key name.' });
        if (payload.value) yield* secrets.set(payload.name, payload.value).pipe(asBadRequest);
        else yield* secrets.remove(payload.name).pipe(asBadRequest);
        return { name: payload.name, status: yield* secrets.status(payload.name) };
      }),
      fix: ({ payload }) =>
        assistant.fix(payload).pipe(
          Effect.map((text) => ({ text })),
          asBadRequest,
        ),
      conversations: () => assistant.conversations(),
      conversation: ({ query }) => assistant.conversation(query.id).pipe(asBadRequest),
      deleteConversation: ({ payload }) =>
        Effect.as(assistant.removeConversation(payload.id), { ok: true }),
      current: ({ query }) => assistant.currentContent(query.id).pipe(asBadRequest),
      apply: ({ payload }) =>
        assistant.applyEdit(payload.target, payload.content, payload.revision).pipe(asBadRequest),
      createSkill: ({ payload }) =>
        assistant
          .createSkill({
            ...payload,
            tags: [...(payload.tags ?? [])],
            install: payload.install && { ...payload.install, agents: [...payload.install.agents] },
          })
          .pipe(asBadRequest),
      createMcp: ({ payload }) =>
        assistant
          .createMcp({
            name: payload.name,
            description: payload.description ?? '',
            definition: payload.definition,
          })
          .pipe(asBadRequest),
      createPlugin: ({ payload }) =>
        installer
          .scaffoldPlugin({
            name: payload.name,
            description: payload.description ?? '',
            skills: [...payload.skills],
            projectId: payload.projectId,
          })
          .pipe(asBadRequest),
      embeddings: () => embeddings.status(),
      chooseEmbeddings: ({ payload }) =>
        embeddings.choose(payload.provider, payload.model).pipe(asBadRequest),
      buildEmbeddings: () =>
        embeddings.build().pipe(
          Effect.map((embedded) => ({ embedded })),
          asBadRequest,
        ),
    });
  }),
);

const ScanHandlers = HttpApiBuilder.group(
  Api,
  'scan',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    return handlers.handleAll({
      progress: () => Effect.sync(() => scanProgress),
      start: () =>
        scanProgress.state === 'running'
          ? Effect.fail(new Conflict({ error: 'A scan is already running.' }))
          : Effect.try({
              try: () => {
                inventoryScan(store).start();
                return { started: true };
              },
              catch: (error) => new Conflict({ error: coreMessage(error) }),
            }),
      project: ({ payload }) =>
        scanProgress.state === 'running'
          ? Effect.fail(new Conflict({ error: 'A scan is already running.' }))
          : Effect.uninterruptible(
              Effect.tryPromise({
                try: () => scanSingleProject(store, payload.projectPath),
                catch: (error) =>
                  error instanceof Error &&
                  (error.message.includes('already running') ||
                    error.message.includes('shutting down'))
                    ? new Conflict({ error: error.message })
                    : new BadRequest({ error: coreMessage(error) }),
              }),
            ),
      history: () => Effect.sync(() => inventoryHistory(store)),
      checkpoint: ({ params }) => attempt(() => readInventoryBaseline(store, params.id)),
    });
  }),
);

/** Runs a core `zod` schema; its first message becomes the 400 the interface shows. */
const validate = <T>(
  schema: { safeParse: (value: unknown) => ZodSafeParse<T> },
  value: unknown,
) => {
  const result = schema.safeParse(value);
  return result.success
    ? Effect.succeed(result.data)
    : Effect.fail(new BadRequest({ error: result.error.issues[0]?.message ?? 'Invalid input.' }));
};
type ZodSafeParse<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: { message: string }[] } };

const SettingsHandlers = HttpApiBuilder.group(
  Api,
  'settings',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    return handlers.handleAll({
      save: ({ payload }) =>
        Effect.tap(validate(SettingsSchema, payload), (settings) =>
          Effect.sync(() => store.put('settings', { id: 'main', ...settings })),
        ),
      aiConfigRoots: () => Effect.promise(() => observedAiRoots(store)),
    });
  }),
);

/**
 * Runs a core operation; a definition conflict is a 409, any other failure a 400. Core promises
 * cannot be cancelled, so a client disconnect must not detach them from the request that shutdown
 * drains.
 */
const core = <T>(run: () => T | Promise<T>) =>
  Effect.uninterruptible(
    Effect.tryPromise({
      try: async () => run(),
      catch: (error) =>
        error instanceof DefinitionConflict
          ? new Conflict({ error: error.message })
          : new BadRequest({ error: coreMessage(error) }),
    }),
  );
const coreMessage = (error: unknown) =>
  error instanceof ZodError
    ? (error.issues[0]?.message ?? 'Invalid input.')
    : error instanceof Error
      ? error.message
      : 'Operation failed.';

/** Runs a core operation whose failures are all invalid requests (400); see `core`. */
const attempt = <T>(run: () => T | Promise<T>) =>
  Effect.uninterruptible(
    Effect.tryPromise({
      try: async () => run(),
      catch: (error) => new BadRequest({ error: coreMessage(error) }),
    }),
  );

const DefinitionsHandlers = HttpApiBuilder.group(
  Api,
  'definitions',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    return handlers.handleAll({
      createPreset: ({ payload }) => core(() => savePreset(store, payload, { createOnly: true })),
      updatePreset: ({ params, payload }) => core(() => updatePreset(store, params.id, payload)),
      removePreset: ({ params, payload }) => core(() => removePreset(store, params.id, payload)),
      previousRule: ({ params }) => attempt(() => previousRuleText(store, params.id)),
      createRule: ({ payload }) => core(() => saveRule(store, payload, { createOnly: true })),
      updateRule: ({ params, payload }) => core(() => updateRule(store, params.id, payload)),
      removeRule: ({ params, payload }) => core(() => removeRule(store, params.id, payload)),
    });
  }),
);

const SourcesHandlers = HttpApiBuilder.group(
  Api,
  'sources',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    return handlers.handleAll({
      preview: ({ payload }) => attempt(() => previewSource(payload)),
      add: ({ payload }) => attempt(() => addSource(store, payload)),
      edit: ({ params, payload }) => attempt(() => editSource(store, params.id, payload)),
      remove: ({ params }) => attempt(() => removeSource(store, params.id)),
      index: ({ params }) => Effect.sync(() => sourceIndex(store, params.id)),
      check: ({ params }) => attempt(() => checkSource(store, params.id)),
      skills: ({ params }) => attempt(() => discoverSourceSkills(store, params.id)),
      import: ({ params, payload }) =>
        attempt(() => importUpstreamSkill(store, params.id, payload.path)),
      discover: ({ payload }) => attempt(() => discoverSkills(store, payload)),
    });
  }),
);

const EntriesHandlers = HttpApiBuilder.group(
  Api,
  'entries',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    return handlers.handleAll({
      detail: ({ params }) => attempt(() => entryDetail(store, params.id)),
      npmVersion: ({ params, payload }) =>
        Effect.tryPromise({
          try: (signal) => checkPublishedVersion(store.entry(params.id), payload.name, signal),
          catch: (error) => new BadRequest({ error: coreMessage(error) }),
        }),
      edit: ({ params, payload }) => attempt(() => editEntry(store, params.id, payload)),
      archive: ({ params }) => attempt(() => archiveEntry(store, params.id)),
      purge: ({ params }) => attempt(() => purgeEntry(store, params.id)),
      file: ({ params }) => attempt(() => entryFile(store, params.id, Number(params.index))),
      writeFile: ({ params, payload }) => attempt(() => writeEntryFile(store, params.id, payload)),
      removeFile: ({ params, payload }) =>
        attempt(() => removeEntryFile(store, params.id, payload)),
      createCustom: ({ payload }) => attempt(() => createCustom(store, payload)),
      fork: ({ payload }) => attempt(() => forkEntry(store, payload)),
      createMcp: ({ payload }) => attempt(() => createMcpEntry(store, payload)),
      importLocal: ({ payload }) => attempt(() => importLocalSkill(store, payload)),
    });
  }),
);

const SetupHandlers = HttpApiBuilder.group(
  Api,
  'setup',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    const assets = yield* Assets;
    return handlers.handleAll({
      detect: ({ payload }) => attempt(() => detectSetup(store, payload)),
      preparePlan: ({ payload }) => attempt(() => preparePlan(store, payload)),
      plan: ({ params }) => attempt(() => planDetail(store, params.id)),
      planChange: ({ params }) => attempt(() => planChange(store, params.id, Number(params.index))),
      apply: ({ params }) => attempt(() => runPlan(store, params.id, 'apply')),
      rollback: ({ params }) => attempt(() => runPlan(store, params.id, 'rollback')),
      recover: ({ params }) => attempt(() => recoverPlanView(store, params.id)),
      projectCounts: assets.projectCounts,
      projectInventory: ({ params }) => attempt(() => projectInventory(store, params.id)),
      editProject: ({ params, payload }) => attempt(() => editProject(store, params.id, payload)),
      checkProject: ({ params, payload }) =>
        attempt(() => checkProjectNow(store, params.id, payload)),
      automation: ({ params, payload }) =>
        attempt(() => setAutomation(store, params.id, payload.enabled)),
      trust: ({ params }) => attempt(() => trustEntry(store, params.id)),
      untrust: ({ params }) => attempt(() => untrustEntry(store, params.id)),
    });
  }),
);

const AiDraftsHandlers = HttpApiBuilder.group(
  Api,
  'aiDrafts',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    const driver = yield* DraftDriver;
    return handlers.handleAll({
      runners: () => Effect.sync(() => aiProviders(store.settings().aiConnections)),
      ollamaModels: () =>
        Effect.tryPromise({
          try: (signal) => getOllamaModels({ signal }),
          catch: (error) => new BadRequest({ error: coreMessage(error) }),
        }),
      list: () => Effect.sync(() => listAiDrafts(store).map(aiDraftView)),
      get: ({ params }) => attempt(() => aiDraftView(aiDraft(store, params.id))),
      start: ({ payload }) => attempt(() => aiDraftView(startAiDraft(store, payload, driver))),
      cancel: ({ params }) =>
        attempt(async () => aiDraftView(await cancelAiDraft(store, params.id))),
    });
  }),
);

const MachinesHandlers = HttpApiBuilder.group(
  Api,
  'machines',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    const access = yield* MachineAccess;
    return handlers.handleAll({
      hosts: () => Effect.promise(() => machineHosts(access.home)),
      compare: ({ payload }) => attempt(() => compareMachine(store, payload, access)),
      sync: ({ payload }) => attempt(() => syncMachine(store, payload, access)),
      apply: ({ payload }) => attempt(() => applyOnMachine(payload, access)),
    });
  }),
);

/** Runs a core operation that reads the network; a client disconnect aborts it (400 on failure). */
const cancellable = <T>(run: (signal: AbortSignal) => Promise<T>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new BadRequest({ error: coreMessage(error) }),
  });

const BackupsHandlers = HttpApiBuilder.group(
  Api,
  'backups',
  Effect.fn(function* (handlers) {
    const { store } = yield* Catalog;
    const transport = yield* BackupTransport;
    const context = (signal?: AbortSignal) => ({ transport, signal });
    return handlers.handleAll({
      reviewLocal: () => attempt(() => reviewBackup(store)),
      destinations: () => Effect.sync(() => backupDestinations(store)),
      saveDestination: ({ payload }) => core(() => saveDestination(store, payload)),
      removeDestination: ({ params, payload }) =>
        core(() => removeDestination(store, params.id, payload)),
      testDestination: ({ params }) =>
        cancellable((signal) => testDestination(store, params.id, context(signal))),
      reviewDestination: ({ params }) =>
        cancellable((signal) => reviewDestination(store, params.id, context(signal))),
      history: ({ params, payload }) =>
        cancellable((signal) => destinationHistory(store, params.id, payload, context(signal))),
      reviewRestore: ({ params, payload }) =>
        cancellable((signal) => reviewRestore(store, params.id, payload, context(signal))),
      inspect: ({ params, payload }) =>
        cancellable((signal) => inspectChange(store, params.id, payload, context(signal))),
      review: ({ params }) => attempt(() => backupReview(store, params.id)),
      sync: ({ params }) => attempt(() => syncReview(store, params.id, context())),
      operations: () => Effect.sync(() => backupOperations(store)),
      operation: ({ params }) => attempt(() => backupOperation(store, params.id, context())),
      retry: ({ params, payload }) =>
        attempt(() => retryOperation(store, params.id, payload, context())),
      status: ({ params }) =>
        cancellable((signal) => operationStatus(store, params.id, context(signal))),
      cancel: ({ params }) => attempt(() => cancelOperation(store, params.id, context())),
      reviewMerge: ({ params }) =>
        cancellable((signal) => reviewMerge(store, params.id, context(signal))),
      closePullRequest: ({ params }) =>
        attempt(() => closePullRequest(store, params.id, context())),
      applyMerge: ({ params }) => attempt(() => applyMerge(store, params.id, context())),
      applyRestore: ({ params }) =>
        cancellable((signal) => applyRestore(store, params.id, context(signal))),
    });
  }),
);

/** Every implemented group; the router layer needs each one. */
export const ApiHandlers = Layer.mergeAll(
  SystemHandlers,
  ReportsHandlers,
  McpHandlers,
  AssetsHandlers,
  InboxHandlers,
  KitsHandlers,
  UpdatesHandlers,
  DocumentsHandlers,
  LinksHandlers,
  InstallHandlers,
  AiHandlers,
  ScanHandlers,
  SettingsHandlers,
  DefinitionsHandlers,
  SourcesHandlers,
  EntriesHandlers,
  SetupHandlers,
  AiDraftsHandlers,
  MachinesHandlers,
  BackupsHandlers,
);
