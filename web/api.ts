import type { Entry, Installation, Plan, Preset, Rule, Settings, Source } from '../src/core/model';
import type { Adapter } from '../src/core/providers';
import type { ScanProgress, ScanResult } from '../src/core/scanner';
import type { ProjectSummary } from '../src/core/workbench-state';
import { getLocale, t } from './i18n';
export interface AppState {
  machine?: { remote: string };
  globalAiFiles?: import('../src/core/model').DocumentLocation[];
  globalAiWarnings?: string[];
  entries: Omit<Entry, 'body'>[];
  sources: Source[];
  projects: ProjectSummary[];
  installations: Installation[];
  presets: Preset[];
  rules: Rule[];
  ruleFindings?: { id: string; findings: import('../src/core/model').Finding[] }[];
  settings: Settings;
  adapters: Adapter[];
  events: { id: number; createdAt: string; action: string; detail: string }[];
  discoveries?: import('../src/core/discovery').Discovery[];
  dataDirectory: string;
  scan: ScanProgress;
  lastScan?: ScanResult;
  plans: (Omit<Plan, 'changes'> & { fileCount: number })[];
  approvals?: { id: string; enabled: boolean }[];
  trust?: { id: string; digest: string }[];
  recoveries?: { id: string; state: string }[];
  suggestions?: import('../src/core/watch').ProjectSuggestion[];
}
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const segments = path.split('/').map((segment) => decodeURIComponent(segment));
  if (
    !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9._%-]+)*$/.test(path) ||
    segments.some((part) => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part))
  )
    throw new Error('Invalid API path.');
  const token = accessToken();
  const response = await fetch(`/api/${path}`, {
    method,
    signal,
    headers: {
      'x-rigshelf-token': token,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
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
type CatalogState = Pick<AppState, 'entries' | 'installations'>;
let catalogCache: { tag: string; value: CatalogState } | undefined;

/** The large catalog part of the state; re-downloaded only when the server reports a change. */
export async function catalogState(signal?: AbortSignal): Promise<CatalogState> {
  const response = await fetch('/api/state/assets', {
    signal,
    headers: {
      'x-rigshelf-token': accessToken(),
      ...(catalogCache ? { 'if-none-match': catalogCache.tag } : {}),
    },
  });
  if (response.status === 304 && catalogCache) return catalogCache.value;
  const data: unknown = await response.json();
  if (!response.ok)
    throw new Error(
      data && typeof data === 'object' && 'error' in data
        ? String(data.error)
        : `Request failed (${response.status})`,
    );
  const tag = response.headers.get('etag');
  catalogCache = tag ? { tag, value: data as CatalogState } : undefined;
  return data as CatalogState;
}

export function apiId(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) throw new Error('Invalid record identifier.');
  return encodeURIComponent(value);
}

export function accessToken(): string {
  const parameters = new URLSearchParams(location.hash.slice(1));
  const incoming = parameters.get('access');
  if (incoming && /^[a-f0-9]{64}$/.test(incoming)) {
    sessionStorage.setItem('rigshelf-access', incoming);
    history.replaceState(null, '', `${location.pathname}#inbox`);
  }
  return sessionStorage.getItem('rigshelf-access') || '';
}
export const formatDate = (date: string | undefined): string =>
  date
    ? new Date(date).toLocaleString(getLocale(), {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : t('Not checked');
const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return new Intl.NumberFormat(getLocale(), {
    style: 'unit',
    unit: BYTE_UNITS[unit],
    unitDisplay: unit ? 'short' : 'long',
    maximumFractionDigits: unit ? 1 : 0,
  }).format(value);
}
export const formatDay = (date: string): string =>
  new Date(date).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' });
export const shortPath = (path: string): string =>
  path.replace(/^\/Users\/[^/]+|^\/home\/[^/]+/, '~');
