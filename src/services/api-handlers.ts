import { Effect, Layer } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import { Api, BadRequest, Conflict, NotFound } from '../api/Api';
import type { DocumentLocation } from '../core/model';
import { Assets } from './Assets';
import { Catalog } from './Catalog';
import { ChangeFeed } from './ChangeFeed';
import { setupHealth } from './health';
import { Kits } from './Kits';
import { mcpTarget, probeMcp } from './mcp-probe';
import { recentReports, recordReport } from './reports';
import { shelves } from './shelves';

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
    return handlers.handleAll({
      list: ({ query }) =>
        assets.query({
          ...query,
          archived: query.archived === 'true',
          bundled: query.bundled === 'true',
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
      pin: ({ payload }) =>
        kits
          .pin(payload.id, [...(payload.add ?? [])], [...(payload.remove ?? [])])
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

/** Every implemented group; the router layer needs each one. */
export const ApiHandlers = Layer.mergeAll(
  SystemHandlers,
  ReportsHandlers,
  McpHandlers,
  AssetsHandlers,
  InboxHandlers,
  KitsHandlers,
);
