import { Duration, Effect, Fiber, Layer, ManagedRuntime, Schedule, Schema, Stream } from 'effect';
import type { DocumentLocation } from '../core/model';
import type { Store } from '../core/store';
import { Assets } from './Assets';
import { AiProviders } from './ai/AiProviders';
import { Assistant, type ChatRequest } from './ai/Assistant';
import { Embeddings } from './ai/Embeddings';
import { assetKinds } from './asset-model';
import { Catalog } from './Catalog';
import { ChangeFeed } from './ChangeFeed';
import { Documents } from './Documents';
import { setupHealth } from './health';
import { Installer } from './Installer';
import { Kits } from './Kits';
import { type Candidate, LinkResolver } from './LinkResolver';
import { mcpTarget, probeMcp } from './mcp-probe';
import { processPendingReports, ReportSchema, recentReports, recordReport } from './reports';
import { isSecretName, Secrets, secretNames } from './Secrets';
import { shelves } from './shelves';
import { Updates } from './Updates';

export class RequestError extends Schema.TaggedError<RequestError>()('RequestError', {
  message: Schema.String,
  status: Schema.Number,
}) {}

const Flag = Schema.Literals(['true', 'false']);
const AssetQueryParams = Schema.Struct({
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
const decodeAssetQuery = Schema.decodeUnknownEffect(AssetQueryParams);

const invalid = (message: string) => new RequestError({ message, status: 400 });
const SaveDocument = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(4096)),
  content: Schema.String,
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
const ApplyUpdates = Schema.Struct({
  paths: Schema.Array(Schema.String.check(Schema.isMaxLength(4096))).check(Schema.isMaxLength(500)),
  force: Schema.optional(Schema.Boolean),
});
const CheckUpdates = Schema.Struct({
  sourceIds: Schema.optional(Schema.Array(Schema.String.check(Schema.isMaxLength(200)))),
});
const UndoUpdate = Schema.Struct({ receiptId: Schema.String.check(Schema.isMaxLength(100)) });
const PolicyPatch = Schema.Struct({
  mode: Schema.optional(Schema.Literals(['ask', 'auto'])),
  checkEveryHours: Schema.optional(Schema.Number),
  autoKeys: Schema.optional(Schema.Array(Schema.String.check(Schema.isMaxLength(300)))),
});
const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const Fix = Schema.Struct({
  text: Text(200_000),
  instruction: Schema.optional(Text(2000)),
  kind: Schema.optional(Text(40)),
});
const KeyInput = Schema.Struct({ name: Text(80), value: Schema.optional(Text(4000)) });
const TaskChoice = Schema.Struct({ provider: Text(60), model: Text(200) });
const Preferences = Schema.Struct({
  tasks: Schema.Struct({
    chat: Schema.optional(TaskChoice),
    fix: Schema.optional(TaskChoice),
    create: Schema.optional(TaskChoice),
    analyze: Schema.optional(TaskChoice),
  }),
});
const Target = Schema.Struct({
  scope: Schema.Literals(['project', 'global']),
  projectId: Schema.optional(Text(200)),
  agents: Schema.Array(Text(40)).check(Schema.isMaxLength(8)),
});
const ApplyEdit = Schema.Struct({ target: Text(4096), content: Text(600_000) });
const CreateSkill = Schema.Struct({
  name: Text(64),
  description: Text(1024),
  body: Text(512 * 1024),
  tags: Schema.optional(Schema.Array(Text(64))),
  install: Schema.optional(Target),
});
const CreateMcp = Schema.Struct({
  name: Text(64),
  description: Schema.optional(Text(1024)),
  definition: Schema.Record(Schema.String, Schema.Unknown),
});
const CreatePlugin = Schema.Struct({
  name: Text(64),
  description: Schema.optional(Text(1024)),
  skills: Schema.Array(Text(64)).check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  projectId: Text(200),
});
const InstallSkill = Schema.Struct({
  entryId: Text(200),
  target: Target,
  overwrite: Schema.optional(Schema.Boolean),
});
export const ChatInput = Schema.Struct({
  conversationId: Schema.optional(Text(100)),
  provider: Schema.optional(Text(60)),
  model: Schema.optional(Text(200)),
  message: Text(20_000),
  attached: Schema.optional(Schema.Array(Text(4096)).check(Schema.isMaxLength(8))),
  projectId: Schema.optional(Text(200)),
});
const Repo = Text(201).check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/));
const CandidateInput = Schema.Union([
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
const KitPin = Schema.Struct({
  id: Text(100),
  add: Schema.optional(Schema.Array(Text(150)).check(Schema.isMaxLength(100))),
  remove: Schema.optional(Schema.Array(Text(150)).check(Schema.isMaxLength(100))),
});
const KitCreate = Schema.Struct({
  name: Text(100).check(Schema.isMinLength(1)),
  description: Schema.optional(Text(1000)),
  parentId: Schema.optional(Schema.NullOr(Text(100))),
  stacks: Schema.optional(Schema.Array(Text(64)).check(Schema.isMaxLength(50))),
});
const EmbeddingChoiceInput = Schema.Struct({ provider: Text(40), model: Text(200) });
const ResolveInput = Schema.Struct({ input: Text(40_000) });
const AddLinks = Schema.Struct({
  candidates: Schema.Array(CandidateInput).check(Schema.isMaxLength(120)),
  importAll: Schema.optional(Schema.Boolean),
});
const CopyDocument = Schema.Struct({
  id: Text(4096),
  projectId: Text(200),
  overwrite: Schema.optional(Schema.Boolean),
});
const RestoreDocument = Schema.Struct({ backupId: Schema.String.check(Schema.isMaxLength(100)) });
const decodeBody = <S extends Schema.Top>(schema: S, body: unknown) =>
  Schema.decodeUnknownEffect(schema)(body).pipe(Effect.mapError((error) => invalid(error.message)));
const requireId = (params: URLSearchParams) => {
  const id = params.get('id');
  return id && id.length <= 4096
    ? Effect.succeed(id)
    : Effect.fail(invalid('An item id is required.'));
};

export function createServices(
  store: Store,
  options: { backgroundChecks?: boolean; secrets?: Layer.Layer<Secrets> } = {},
) {
  const layer = Assistant.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Documents.layer,
        ChangeFeed.layer,
        Updates.layer,
        AiProviders.layer,
        Installer.layer,
        LinkResolver.layer,
        Kits.layer,
        Embeddings.layer,
      ),
    ),
    Layer.provideMerge(Assets.layer),
    Layer.provideMerge(Layer.merge(Catalog.layer(store), options.secrets ?? Secrets.layer)),
  );
  const runtime = ManagedRuntime.make(layer);

  const route = Effect.fn('http.route')(function* (
    method: string,
    path: string,
    params: URLSearchParams,
    body: unknown,
  ) {
    const assets = yield* Assets;
    const documents = yield* Documents;
    const feed = yield* ChangeFeed;
    const updates = yield* Updates;
    const ai = yield* AiProviders;
    const assistant = yield* Assistant;
    const installer = yield* Installer;
    const secrets = yield* Secrets;
    const links = yield* LinkResolver;
    const kits = yield* Kits;
    const embeddings = yield* Embeddings;
    const asRequest = Effect.mapError((error: { message: string }) => invalid(error.message));
    const updateFailure = Effect.mapError((error: { message: string }) => invalid(error.message));
    const documentFailure = Effect.mapError((error: { message: string }) => invalid(error.message));
    if (method === 'GET' && path === 'assets') {
      const query = yield* decodeAssetQuery(Object.fromEntries(params)).pipe(
        Effect.mapError((error) => invalid(error.message)),
      );
      return yield* assets.query({
        ...query,
        archived: query.archived === 'true',
        bundled: query.bundled === 'true',
      });
    }
    if (method === 'GET' && path === 'asset') {
      const id = params.get('id');
      if (!id || id.length > 4096) return yield* invalid('Asset id is required.');
      const asset = yield* assets.get(id);
      if (!asset) return yield* new RequestError({ message: 'Asset not found.', status: 404 });
      return asset;
    }
    if (method === 'GET' && path === 'shelves') return shelves;
    if (method === 'GET' && path === 'inbox') return yield* feed.changes();
    if (method === 'GET' && path === 'ai/providers') {
      const keys: Record<string, string> = {};
      for (const name of secretNames) keys[name] = yield* secrets.status(name);
      return { providers: yield* ai.list(), preferences: yield* ai.preferences(), keys };
    }
    if (method === 'GET' && path === 'ai/models') {
      const provider = params.get('provider');
      if (!provider) return yield* invalid('Choose a provider.');
      return yield* ai.models(provider).pipe(asRequest);
    }
    if (method === 'POST' && path === 'ai/preferences') {
      const input = yield* decodeBody(Preferences, body);
      return yield* ai.setPreferences(input.tasks);
    }
    if (method === 'POST' && path === 'ai/keys') {
      const input = yield* decodeBody(KeyInput, body);
      if (!isSecretName(input.name)) return yield* invalid('Unknown key name.');
      if (input.value) yield* secrets.set(input.name, input.value).pipe(asRequest);
      else yield* secrets.remove(input.name).pipe(asRequest);
      return { name: input.name, status: yield* secrets.status(input.name) };
    }
    if (method === 'POST' && path === 'ai/fix') {
      const input = yield* decodeBody(Fix, body);
      return { text: yield* assistant.fix(input).pipe(asRequest) };
    }
    if (method === 'GET' && path === 'ai/conversations') return yield* assistant.conversations();
    if (method === 'GET' && path === 'ai/conversation')
      return yield* assistant.conversation(yield* requireId(params)).pipe(asRequest);
    if (method === 'POST' && path === 'ai/conversation/delete') {
      yield* assistant.removeConversation(yield* requireId(params));
      return { ok: true };
    }
    if (method === 'GET' && path === 'ai/current')
      return yield* assistant.currentContent(yield* requireId(params)).pipe(asRequest);
    if (method === 'POST' && path === 'ai/apply') {
      const input = yield* decodeBody(ApplyEdit, body);
      return yield* assistant.applyEdit(input.target, input.content).pipe(asRequest);
    }
    if (method === 'POST' && path === 'ai/create-skill') {
      const input = yield* decodeBody(CreateSkill, body);
      return yield* assistant
        .createSkill({
          ...input,
          tags: [...(input.tags ?? [])],
          install: input.install && { ...input.install, agents: [...input.install.agents] },
        })
        .pipe(asRequest);
    }
    if (method === 'POST' && path === 'ai/create-mcp') {
      const input = yield* decodeBody(CreateMcp, body);
      return yield* assistant
        .createMcp({
          name: input.name,
          description: input.description ?? '',
          definition: input.definition,
        })
        .pipe(asRequest);
    }
    if (method === 'POST' && path === 'ai/create-plugin') {
      const input = yield* decodeBody(CreatePlugin, body);
      return yield* installer
        .scaffoldPlugin({
          name: input.name,
          description: input.description ?? '',
          skills: [...input.skills],
          projectId: input.projectId,
        })
        .pipe(asRequest);
    }
    if (method === 'POST' && path === 'install/skill') {
      const input = yield* decodeBody(InstallSkill, body);
      return yield* installer
        .installSkill(
          input.entryId,
          { ...input.target, agents: [...input.target.agents] },
          { overwrite: input.overwrite },
        )
        .pipe(asRequest);
    }
    if (method === 'GET' && path === 'ai/embeddings') return yield* embeddings.status();
    if (method === 'POST' && path === 'ai/embeddings/choose') {
      const input = yield* decodeBody(EmbeddingChoiceInput, body);
      return yield* embeddings.choose(input.provider, input.model).pipe(asRequest);
    }
    if (method === 'POST' && path === 'ai/embeddings/build')
      return { embedded: yield* embeddings.build().pipe(asRequest) };
    if (method === 'GET' && path === 'kits') return yield* kits.list();
    if (method === 'GET' && path === 'kit/items')
      return yield* kits.items(yield* requireId(params)).pipe(asRequest);
    if (method === 'POST' && path === 'kit/pin') {
      const input = yield* decodeBody(KitPin, body);
      return yield* kits
        .pin(input.id, [...(input.add ?? [])], [...(input.remove ?? [])])
        .pipe(asRequest);
    }
    if (method === 'POST' && path === 'kit/create') {
      const input = yield* decodeBody(KitCreate, body);
      return yield* kits
        .create({
          name: input.name,
          description: input.description ?? '',
          parentId: input.parentId ?? null,
          stacks: [...(input.stacks ?? [])],
        })
        .pipe(asRequest);
    }
    if (method === 'POST' && path === 'mcp/target') {
      const input = yield* decodeBody(Schema.Struct({ id: Text(200) }), body);
      const definition = store.entry(input.id)?.mcp;
      if (!definition) return yield* invalid('Choose an MCP server from the library.');
      return mcpTarget(definition);
    }
    if (method === 'POST' && path === 'mcp/test') {
      const input = yield* decodeBody(Schema.Struct({ id: Text(200), digest: Text(64) }), body);
      const definition = store.entry(input.id)?.mcp;
      if (!definition) return yield* invalid('Choose an MCP server from the library.');
      if (mcpTarget(definition).digest !== input.digest)
        return yield* new RequestError({
          message: 'The definition changed since you reviewed it. Review it again.',
          status: 409,
        });
      return yield* Effect.promise(() => probeMcp(definition));
    }
    if (method === 'GET' && path === 'health')
      return yield* Effect.promise(() =>
        setupHealth({
          entries: store.entries(true),
          installations: store.installations(),
          projects: store.projects(),
          globalFiles:
            store.get<{ files: DocumentLocation[] }>('global-ai-inventory', 'main')?.files ?? [],
        }),
      );
    if (method === 'GET' && path === 'reports') return recentReports(store);
    if (method === 'POST' && path === 'reports') {
      const input = yield* Effect.try({
        try: () => ReportSchema.parse(body),
        catch: () => invalid('A report needs at least a path.'),
      });
      return recordReport(store, input);
    }
    if (method === 'POST' && path === 'link/resolve') {
      const input = yield* decodeBody(ResolveInput, body);
      return yield* links.resolve(input.input).pipe(asRequest);
    }
    if (method === 'POST' && path === 'link/add') {
      const input = yield* decodeBody(AddLinks, body);
      return yield* links.add(input.candidates as unknown as Candidate[], input.importAll ?? true);
    }
    if (method === 'GET' && path === 'updates')
      return yield* updates.list(params.get('project') ?? undefined);
    if (method === 'POST' && path === 'updates/check') {
      const input = yield* decodeBody(CheckUpdates, body ?? {});
      return yield* updates.check(input.sourceIds ? [...input.sourceIds] : undefined);
    }
    if (method === 'GET' && path === 'updates/diff') {
      const target = params.get('path');
      if (!target) return yield* invalid('A path is required.');
      return yield* updates.diff(target).pipe(updateFailure);
    }
    if (method === 'POST' && path === 'updates/apply') {
      const input = yield* decodeBody(ApplyUpdates, body);
      return yield* updates.apply([...input.paths], { force: input.force }).pipe(updateFailure);
    }
    if (method === 'POST' && path === 'updates/undo') {
      const input = yield* decodeBody(UndoUpdate, body);
      return yield* updates.undo(input.receiptId).pipe(updateFailure);
    }
    if (method === 'GET' && path === 'updates/policy') return yield* updates.policy();
    if (method === 'POST' && path === 'updates/policy') {
      const input = yield* decodeBody(PolicyPatch, body);
      return yield* updates.setPolicy({
        ...input,
        autoKeys: input.autoKeys ? [...input.autoKeys] : undefined,
      });
    }
    if (method === 'POST' && path === 'inbox/seen') {
      yield* feed.markSeen();
      return { ok: true };
    }
    if (method === 'GET' && path === 'document')
      return yield* documents.read(yield* requireId(params)).pipe(documentFailure);
    if (method === 'POST' && path === 'document') {
      const input = yield* decodeBody(SaveDocument, body);
      return yield* documents.save(input.id, input.content, input.digest).pipe(documentFailure);
    }
    if (method === 'GET' && path === 'document/backups')
      return yield* documents.backups(yield* requireId(params));
    if (method === 'POST' && path === 'document/copy') {
      const input = yield* decodeBody(CopyDocument, body);
      return yield* documents
        .copyToProject(input.id, input.projectId, input.overwrite ?? false)
        .pipe(documentFailure);
    }
    if (method === 'POST' && path === 'document/restore') {
      const input = yield* decodeBody(RestoreDocument, body);
      return yield* documents.restore(input.backupId).pipe(documentFailure);
    }
    return yield* new RequestError({ message: 'Unknown route.', status: 404 });
  });

  const reportPass = options.backgroundChecks
    ? runtime.runFork(
        Effect.promise(() => {
          try {
            store.syncLegacyCatalog();
          } catch {}
          return processPendingReports(store).catch(() => 0);
        }).pipe(Effect.repeat(Schedule.spaced(Duration.seconds(20)))),
      )
    : undefined;
  const background = options.backgroundChecks
    ? runtime.runFork(
        Updates.use((updates) => updates.checkIfDue()).pipe(
          Effect.catch(() => Effect.void),
          Effect.repeat(Schedule.spaced(Duration.hours(1))),
          Effect.delay(Duration.seconds(20)),
        ),
      )
    : undefined;

  const chat = (body: unknown, signal: AbortSignal): ReadableStream<Uint8Array> => {
    const encoder = new TextEncoder();
    const events = Stream.unwrap(
      Effect.gen(function* () {
        const input = yield* Schema.decodeUnknownEffect(ChatInput)(body).pipe(
          Effect.mapError((error) => invalid(error.message)),
        );
        const assistant = yield* Assistant;
        return assistant.chat({
          ...input,
          attached: input.attached ? [...input.attached] : undefined,
        } as ChatRequest);
      }),
    ).pipe(
      Stream.catch((error) => Stream.succeed({ type: 'error' as const, message: error.message })),
      Stream.map((event) => encoder.encode(`${JSON.stringify(event)}\n`)),
    );
    let fiber: Fiber.Fiber<void> | undefined;
    const stop = () => {
      if (fiber) runtime.runFork(Fiber.interrupt(fiber));
    };
    return new ReadableStream<Uint8Array>({
      start(controller) {
        fiber = runtime.runFork(
          Stream.runForEach(events, (bytes) => Effect.sync(() => controller.enqueue(bytes))).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                try {
                  controller.close();
                } catch {}
              }),
            ),
          ),
        );
        signal.addEventListener('abort', stop, { once: true });
      },
      cancel: stop,
    });
  };

  return {
    chat,
    handle: (method: string, path: string, params: URLSearchParams, body?: unknown) =>
      runtime.runPromise(
        route(method, path, params, body).pipe(
          Effect.map((body) => ({ status: 200, body }) as const),
          Effect.catchTag('RequestError', (error) =>
            Effect.succeed({ status: error.status, body: { error: error.message } } as const),
          ),
        ),
      ),
    runtime,
    dispose: async () => {
      if (background) await runtime.runPromise(Fiber.interrupt(background));
      if (reportPass) await runtime.runPromise(Fiber.interrupt(reportPass));
      await runtime.dispose();
    },
  };
}
export type Services = ReturnType<typeof createServices>;
