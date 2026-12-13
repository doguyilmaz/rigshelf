import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { VERSION } from '../version';

const RELEASES = 'https://api.github.com/repos/doguyilmaz/rigshelf/releases/latest';
const DAY_MS = 24 * 60 * 60 * 1000;
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;

type VersionCache = { checkedAt: number; latest: string };

export function newer(candidate: string, current = VERSION): boolean {
  const next = VERSION_PATTERN.exec(candidate);
  const installed = VERSION_PATTERN.exec(current);
  if (!next || !installed) return false;
  for (let index = 1; index <= 3; index++) {
    const difference = Number(next[index]) - Number(installed[index]);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

export function versionChecksDisabled(environment = process.env): boolean {
  return Boolean(environment.RIGSHELF_NO_UPDATE_CHECK || environment.CI);
}

async function cached(directory: string): Promise<VersionCache | undefined> {
  const raw = await readFile(join(directory, 'version-check.json'), 'utf8').catch(() => undefined);
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw) as Partial<VersionCache>;
    return typeof value.checkedAt === 'number' && typeof value.latest === 'string'
      ? { checkedAt: value.checkedAt, latest: value.latest }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Asks GitHub for the latest published release; the version string only, nothing is sent. */
export async function latestVersion(fetcher: typeof fetch = fetch): Promise<string> {
  const response = await fetcher(RELEASES, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'rigshelf' },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for the latest release.`);
  const tag = ((await response.json()) as { tag_name?: unknown }).tag_name;
  if (typeof tag !== 'string' || !VERSION_PATTERN.test(tag))
    throw new Error('The latest release has no version tag.');
  return tag.replace(/^v/, '');
}

/** The latest version, checked at most once a day; `force` checks now. RIGSHELF_NO_UPDATE_CHECK and CI turn checks off. */
export async function checkVersion(
  directory: string,
  options: {
    force?: boolean;
    fetcher?: typeof fetch;
    now?: number;
    environment?: NodeJS.ProcessEnv;
  } = {},
): Promise<string | undefined> {
  const now = options.now ?? Date.now();
  const previous = await cached(directory);
  if (
    versionChecksDisabled(options.environment) ||
    (!options.force && previous && now - previous.checkedAt < DAY_MS)
  )
    return previous?.latest;
  const latest = await latestVersion(options.fetcher).catch(() => undefined);
  if (!latest) return previous?.latest;
  await writeFile(
    join(directory, 'version-check.json'),
    JSON.stringify({ checkedAt: now, latest }),
  ).catch(() => undefined);
  return latest;
}

/** The reminder from the last check, without a network request. */
export async function updateReminder(directory: string): Promise<string | undefined> {
  if (versionChecksDisabled()) return undefined;
  const latest = (await cached(directory))?.latest;
  return latest && newer(latest) ? latest : undefined;
}
