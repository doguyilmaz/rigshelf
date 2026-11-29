import { Effect, Layer } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import { Api, BadRequest, Conflict } from '../api/Api';
import type { DocumentLocation } from '../core/model';
import { Catalog } from './Catalog';
import { setupHealth } from './health';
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

/** Every implemented group; the router layer needs each one. */
export const ApiHandlers = Layer.mergeAll(SystemHandlers, ReportsHandlers, McpHandlers);
