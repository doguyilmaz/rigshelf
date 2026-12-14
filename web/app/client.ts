import { QueryClient } from '@tanstack/react-query';
import type { HttpApi, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api';
import type { Api } from '../../src/api/Api';
import { accessToken } from '../api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 },
  },
});

type ApiGroups = typeof Api extends HttpApi.HttpApi<string, infer Groups> ? Groups : never;
type ApiEndpoint = HttpApiGroup.Endpoints<ApiGroups>;
/** Every route in `src/api/Api.ts`, keyed `METHOD /path`; types only, no runtime import. */
type RouteKey<E> = E extends {
  readonly method: infer M extends string;
  readonly path: infer P extends string;
}
  ? `${M} ${P}`
  : never;
type Routes = { [E in ApiEndpoint as RouteKey<E>]: E };
export type Route = keyof Routes;
export type Success<R extends Route> = HttpApiEndpoint.Success<Routes[R]>['Type'];
type Payload<R extends Route> = HttpApiEndpoint.Payload<Routes[R]>['Type'];
type Query<R extends Route> = HttpApiEndpoint.Query<Routes[R]>['Type'];
type PathParams<R extends Route> = HttpApiEndpoint.Params<Routes[R]>['Type'];
/** GET routes take their query; others take their JSON body. */
type Input<R extends Route> = R extends `GET ${string}` ? Query<R> : Payload<R>;

/** Routes with `:name` segments need their values; they are encoded into the path. */
type CallOptions<R extends Route> = { signal?: AbortSignal } & ([PathParams<R>] extends [never]
  ? { params?: undefined }
  : { params: PathParams<R> });

/** Typed call to a route defined in the shared API; the request and the response follow its schemas. */
export async function call<R extends Route>(
  route: R,
  ...[input, options]: [PathParams<R>] extends [never]
    ? [Input<R>] extends [never]
      ? [input?: undefined, options?: CallOptions<R>]
      : Record<never, never> extends Input<R>
        ? [input?: Input<R>, options?: CallOptions<R>]
        : [input: Input<R>, options?: CallOptions<R>]
    : [Input<R>] extends [never]
      ? [input: undefined, options: CallOptions<R>]
      : [input: Input<R>, options: CallOptions<R>]
): Promise<Success<R>> {
  const [method, template] = String(route).split(' ') as [string, string];
  const params = (options?.params ?? {}) as Record<string, string>;
  const path = template.replace(/:(\w+)/g, (_, name: string) =>
    encodeURIComponent(params[name] ?? ''),
  );
  const body = method === 'GET' ? undefined : (input ?? {});
  const search = new URLSearchParams();
  if (method === 'GET' && input)
    for (const [key, value] of Object.entries(input))
      if (value !== undefined && value !== '') search.set(key, String(value));
  const response = await fetch(search.size ? `${path}?${search}` : path, {
    method,
    signal: options?.signal,
    headers: {
      'x-rigshelf-token': accessToken(),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data: unknown = text ? JSON.parse(text) : undefined;
  if (!response.ok)
    throw new Error(
      data && typeof data === 'object' && 'error' in data
        ? String(data.error)
        : response.status === 400
          ? 'The request was not valid.'
          : `Request failed (${response.status})`,
    );
  return data as Success<R>;
}

/** Queries that read catalog contents; provider, model and settings queries are left alone. */
const catalogKeys = new Set([
  'workbench-catalog',
  'project-counts',
  'project-inventory',
  'assets',
  'asset',
  'inbox',
  'updates',
  'update-policy',
  'update-diff',
  'kits',
  'kit-items',
  'kit-add-search',
  'reports',
  'health',
  'document',
  'document-backups',
  'ai-current',
  'rule-previous',
  'conversations',
  'embeddings',
]);

/** Refreshes what a catalog change can affect, without re-running provider or model lookups. */
export function invalidateCatalog(): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => catalogKeys.has(String(query.queryKey[0])),
  });
}
