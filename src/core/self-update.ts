import { createHash } from 'node:crypto';
import { chmod, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { readBounded } from './bounded-read';

export type Channel = 'brew' | 'system' | 'windows' | 'npm' | 'binary' | 'source';

const RELEASES = 'https://github.com/doguyilmaz/rigshelf/releases';
const DOWNLOADS = `${RELEASES}/download`;
const PROBE_TIMEOUT_MS = 15_000;
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const MAX_BINARY_BYTES = 512 * 1024 * 1024;

export async function installChannel(
  main = Bun.main,
  executable = process.execPath,
  platform = process.platform,
): Promise<Channel> {
  if (main.startsWith('/$bunfs/') || /^[A-Za-z]:[\\/]~BUN[\\/]/.test(main)) {
    if (platform === 'win32') return 'windows';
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
  if (channel === 'windows') return `scoop update rigshelf, or download it from ${RELEASES}`;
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
  const tooLarge = () => new Error(`Download is unexpectedly large: ${url}`);
  if (Number(response.headers.get('content-length') ?? 0) > MAX_DOWNLOAD_BYTES) throw tooLarge();
  if (!response.body) throw new Error(`Download was empty: ${url}`);
  return new Uint8Array(await readBounded(response.body, MAX_DOWNLOAD_BYTES, tooLarge));
}

export function expectedChecksum(listing: string, asset: string): string {
  for (const line of listing.split('\n')) {
    const [hash, name] = line.trim().split(/\s+\*?/);
    if (name === asset && hash && /^[0-9a-f]{64}$/.test(hash)) return hash;
  }
  throw new Error(`checksums.txt does not list ${asset}.`);
}

function field(header: Uint8Array, start: number, length: number): string {
  const bytes = header.subarray(start, start + length);
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end));
}

/**
 * The `rigshelf` executable inside a release archive. The archive must hold exactly that one regular
 * file; links, folders and anything else are refused rather than unpacked.
 */
export function binaryFromArchive(archive: Uint8Array): Uint8Array {
  const tar = gunzipSync(archive, { maxOutputLength: MAX_BINARY_BYTES });
  let found: Uint8Array | undefined;
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = Number.parseInt(field(header, 124, 12).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('The release archive is damaged.');
    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156] ?? 0);
    const prefix = field(header, 345, 155);
    const name = `${prefix ? `${prefix}/` : ''}${field(header, 0, 100)}`.replace(/^\.\//, '');
    const body = offset + 512;
    offset = body + Math.ceil(size / 512) * 512;
    if (type === 'x' || type === 'g') continue;
    if (type !== '0' || name !== 'rigshelf' || found)
      throw new Error(`The release archive holds an unexpected entry: ${name || type}.`);
    if (body + size > tar.length) throw new Error('The release archive is damaged.');
    found = tar.subarray(body, body + size);
  }
  if (!found) throw new Error('The release archive has no rigshelf executable.');
  return found;
}

async function reportedVersion(candidate: string): Promise<string> {
  const probe = Bun.spawn([candidate, '--version'], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const deadline = setTimeout(() => probe.kill('SIGKILL'), PROBE_TIMEOUT_MS);
  try {
    const reader = probe.stdout.getReader();
    let output = '';
    while (output.length < 200) {
      const { done, value } = await reader.read();
      if (done) break;
      output += new TextDecoder().decode(value);
    }
    if (output.length >= 200) probe.kill('SIGKILL');
    reader.releaseLock();
    const code = await probe.exited;
    return code === 0 && output.length < 200 ? output.trim() : `exit ${code}`;
  } finally {
    clearTimeout(deadline);
  }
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
    const candidate = join(work, 'rigshelf');
    await writeFile(candidate, binaryFromArchive(archive), { mode: 0o700, flag: 'wx' });
    const reported = await reportedVersion(candidate);
    if (reported !== `Rigshelf ${version}`)
      throw new Error(`The downloaded binary reported "${reported}" instead of ${version}.`);
    await chmod(candidate, 0o755);
    await rename(candidate, executable);
    return executable;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
