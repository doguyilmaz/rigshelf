import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { VERSION } from '../version';

const RELEASES = 'https://api.github.com/repos/doguyilmaz/rigshelf/releases/latest';
const DAY_MS = 24 * 60 * 60 * 1000;
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;

/** `checkedAt` is the last attempt; `latest` the last version GitHub reported, if any. */
type VersionCache = { checkedAt: number; latest?: string };
const CACHE = 'version-check.json';
const pending = new Map<string, Promise<string | undefined>>();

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
  const path = join(directory, CACHE);
  const stats = await lstat(path).catch(() => undefined);
  if (!stats?.isFile() || stats.size > 4096) return undefined;
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as Partial<VersionCache>;
    if (typeof value.checkedAt !== 'number') return undefined;
    return typeof value.latest === 'string' && VERSION_PATTERN.test(value.latest)
      ? { checkedAt: value.checkedAt, latest: value.latest }
      : { checkedAt: value.checkedAt };
  } catch {
    return undefined;
  }
}

/** Replaces the cache file itself, never a file a link points to. */
async function remember(directory: string, value: VersionCache): Promise<void> {
  const temporary = join(directory, `${CACHE}.${randomUUID()}.tmp`);
  let created = false;
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    created = true;
    await rename(temporary, join(directory, CACHE));
  } catch {
    if (created) await rm(temporary, { force: true });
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
  if (versionChecksDisabled(options.environment)) return undefined;
  const now = options.now ?? Date.now();
  const previous = await cached(directory);
  if (!options.force && previous && now - previous.checkedAt < DAY_MS) return previous.latest;
  const running = pending.get(directory);
  if (running) return running;
  const check = latestVersion(options.fetcher)
    .catch(() => undefined)
    .then(async (latest) => {
      await remember(directory, { checkedAt: now, latest: latest ?? previous?.latest });
      return latest ?? previous?.latest;
    })
    .finally(() => pending.delete(directory));
  pending.set(directory, check);
  return check;
}

/** The reminder from the last check, without a network request. */
export async function updateReminder(
  directory: string,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  if (versionChecksDisabled(environment)) return undefined;
  const latest = (await cached(directory))?.latest;
  return latest && newer(latest) ? latest : undefined;
}
