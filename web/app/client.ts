import { QueryClient } from '@tanstack/react-query';
import type { HttpApi, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api';
import type { Api } from '../../src/api/Api';
import { accessToken } from '../api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 },
  },
});

export type Params = Record<string, string | number | boolean | undefined>;

export async function v2<T>(
  path: string,
  params: Params = {},
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(path)) throw new Error('Invalid API path.');
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== '') search.set(key, String(value));
  const query = search.size ? `?${search}` : '';
  const response = await fetch(`/api/v2/${path}${query}`, {
    method: init.method ?? 'GET',
    signal: init.signal,
    headers: {
      'x-rigshelf-token': accessToken(),
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data: unknown = await response.json();
  if (!response.ok)
    throw new Error(
      data && typeof data === 'object' && 'error' in data
        ? String(data.error)
        : `Request failed (${response.status})`,
    );
  return data as T;
}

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
/** GET routes take their query; others take their JSON body. */
type Input<R extends Route> = R extends `GET ${string}` ? Query<R> : Payload<R>;

interface CallOptions {
  signal?: AbortSignal;
}

/** Typed call to a route defined in the shared API; the request and the response follow its schemas. */
export async function call<R extends Route>(
  route: R,
  ...[input, options]: [Input<R>] extends [never]
    ? [input?: undefined, options?: CallOptions]
    : Record<never, never> extends Input<R>
      ? [input?: Input<R>, options?: CallOptions]
      : [input: Input<R>, options?: CallOptions]
): Promise<Success<R>> {
  const [method, path] = String(route).split(' ') as [string, string];
  const body = method === 'GET' ? undefined : input;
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
  'assets',
  'asset',
  'inbox',
  'updates',
  'update-diff',
  'kits',
  'kit-items',
  'reports',
  'health',
  'document',
  'document-backups',
  'ai-current',
  'conversations',
  'embeddings',
]);

/** Refreshes what a catalog change can affect, without re-running provider or model lookups. */
export function invalidateCatalog(): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => catalogKeys.has(String(query.queryKey[0])),
  });
}
