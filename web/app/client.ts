import { QueryClient } from '@tanstack/react-query';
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

/** Legacy state and v2 queries both read the catalog; refresh both after any change. */
export function invalidateCatalog(): Promise<void> {
  return queryClient.invalidateQueries();
}
