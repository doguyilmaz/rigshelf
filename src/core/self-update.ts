import { createHash } from 'node:crypto';
import { chmod, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type Channel = 'brew' | 'system' | 'npm' | 'binary' | 'source';

const DOWNLOADS = 'https://github.com/doguyilmaz/rigshelf/releases/download';

export async function installChannel(
  main = Bun.main,
  executable = process.execPath,
): Promise<Channel> {
  if (main.includes('$bunfs') || main.includes('~BUN')) {
    const resolved = await realpath(executable).catch(() => executable);
    if (/[\\/](Caskroom|Cellar)[\\/]/.test(resolved)) return 'brew';
    return /^\/usr\/(bin|lib|share)\//.test(resolved) ? 'system' : 'binary';
  }
  return /@doguyilmaz[\\/]rigshelf[\\/]/.test(main) ? 'npm' : 'source';
}

/** What the user runs to update when Rigshelf does not replace itself. */
export function updateCommand(channel: Channel): string {
  if (channel === 'brew') return 'brew upgrade --cask doguyilmaz/tap/rigshelf';
  if (channel === 'system') return 'sudo apt upgrade rigshelf (or dnf upgrade rigshelf)';
  if (channel === 'npm') return 'bunx @doguyilmaz/rigshelf@latest ui';
  if (channel === 'source') return 'git pull && bun install';
  return 'rigshelf update';
}

export function releaseAsset(
  version: string,
  platform = process.platform,
  arch = process.arch,
): string {
  if (platform === 'win32')
    throw new Error('Rigshelf cannot replace itself on Windows. Download the new release instead.');
  return `rigshelf_${version}_${platform}_${arch === 'x64' ? 'amd64' : arch}.tar.gz`;
}

async function download(fetcher: typeof fetch, url: string): Promise<Uint8Array> {
  const response = await fetcher(url, {
    headers: { 'user-agent': 'rigshelf' },
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

export function expectedChecksum(listing: string, asset: string): string {
  for (const line of listing.split('\n')) {
    const [hash, name] = line.trim().split(/\s+\*?/);
    if (name === asset && hash && /^[0-9a-f]{64}$/.test(hash)) return hash;
  }
  throw new Error(`checksums.txt does not list ${asset}.`);
}

/**
 * Replaces the running executable with the release binary after checking it against the release's
 * checksums.txt and running `--version` on it. The old binary stays until the new one is in place.
 */
export async function replaceBinary(
  version: string,
  options: { executable?: string; fetcher?: typeof fetch } = {},
): Promise<string> {
  const fetcher = options.fetcher ?? fetch;
  const executable = await realpath(options.executable ?? process.execPath);
  const asset = releaseAsset(version);
  const base = `${DOWNLOADS}/v${version}`;
  const listing = new TextDecoder().decode(await download(fetcher, `${base}/checksums.txt`));
  const expected = expectedChecksum(listing, asset);
  const archive = await download(fetcher, `${base}/${asset}`);
  const actual = createHash('sha256').update(archive).digest('hex');
  if (actual !== expected)
    throw new Error(`${asset} does not match checksums.txt; nothing was changed.`);
  const work = await mkdtemp(join(dirname(executable), '.rigshelf-update-')).catch(() => {
    throw new Error(
      `Rigshelf cannot write next to ${executable}. Reinstall it from the release page.`,
    );
  });
  try {
    await writeFile(join(work, asset), archive);
    const extract = Bun.spawn(['tar', '-xzf', join(work, asset), '-C', work, 'rigshelf'], {
      stdout: 'ignore',
      stderr: 'pipe',
    });
    if ((await extract.exited) !== 0) throw new Error(`Could not unpack ${asset}.`);
    const candidate = join(work, 'rigshelf');
    await chmod(candidate, 0o755);
    const probe = Bun.spawn([candidate, '--version'], { stdout: 'pipe', stderr: 'ignore' });
    const reported = (await new Response(probe.stdout).text()).trim();
    if ((await probe.exited) !== 0 || reported !== `Rigshelf ${version}`)
      throw new Error(`The downloaded binary reported "${reported}" instead of ${version}.`);
    await rename(candidate, executable);
    return executable;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
