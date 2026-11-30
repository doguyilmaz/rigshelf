import { Duration, Effect, Fiber, Layer, ManagedRuntime, Schedule, Schema, Stream } from 'effect';
import { HttpRouter, HttpServer } from 'effect/http';
import { HttpApi, HttpApiBuilder } from 'effect/http-api';
import { Api } from '../api/Api';
import { ChatInput } from '../api/schemas';
import type { BackupTransportFactory } from '../core/backup-transport';
import type { MachineAccess as MachineAccessOptions } from '../core/machine-routes';
import type { Store } from '../core/store';
import type { AiDriver } from '../platform/ai-runner';
import { Assets } from './Assets';
import { AiProviders } from './ai/AiProviders';
import { Assistant, type ChatRequest } from './ai/Assistant';
import { DraftDriver } from './ai/DraftDriver';
import { Embeddings } from './ai/Embeddings';
import { ApiHandlers } from './api-handlers';
import { BackupTransport } from './BackupTransport';
import { Catalog } from './Catalog';
import { ChangeFeed } from './ChangeFeed';
import { Documents } from './Documents';
import { Installer } from './Installer';
import { Kits } from './Kits';
import { LinkResolver } from './LinkResolver';
import { MachineAccess } from './MachineAccess';
import { processPendingReports } from './reports';
import { Secrets } from './Secrets';
import { Updates } from './Updates';

/** Each route as `METHOD` plus a pattern; `:name` segments match one path segment. */
const apiRoutes: { method: string; pattern: RegExp }[] = [];
HttpApi.reflect(Api, {
  onGroup: () => {},
  onEndpoint: ({ endpoint }) =>
    apiRoutes.push({
      method: endpoint.method,
      pattern: new RegExp(`^${endpoint.path.replace(/:\w+/g, '[^/]+')}$`),
    }),
});

export function createServices(
  store: Store,
  options: {
    backgroundChecks?: boolean;
    secrets?: Layer.Layer<Secrets>;
    aiDriver?: AiDriver;
    machineAccess?: MachineAccessOptions;
    backupTransport?: BackupTransportFactory;
  } = {},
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
    Layer.provideMerge(
      options.aiDriver ? Layer.succeed(DraftDriver, options.aiDriver) : Layer.empty,
    ),
    Layer.provideMerge(
      options.machineAccess ? Layer.succeed(MachineAccess, options.machineAccess) : Layer.empty,
    ),
    Layer.provideMerge(
      options.backupTransport
        ? Layer.succeed(BackupTransport, options.backupTransport)
        : Layer.empty,
    ),
  );
  const runtime = ManagedRuntime.make(layer);
  const api = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(Api).pipe(
      Layer.provide(ApiHandlers),
      Layer.provide(Layer.effectContext(runtime.contextEffect)),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );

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
          Effect.mapError((error) => ({ message: error.message })),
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
    /** Routes defined in `src/api/Api.ts`; everything else still goes through `handle`. */
    api: {
      handles: (method: string, pathname: string) =>
        apiRoutes.some((route) => route.method === method && route.pattern.test(pathname)),
      fetch: (request: Request) => api.handler(request),
    },
    runtime,
    dispose: async () => {
      if (background) await runtime.runPromise(Fiber.interrupt(background));
      if (reportPass) await runtime.runPromise(Fiber.interrupt(reportPass));
      await api.dispose();
      await runtime.dispose();
    },
  };
}
export type Services = ReturnType<typeof createServices>;
