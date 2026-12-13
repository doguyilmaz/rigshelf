import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  connectIntegration,
  integrationState,
  integrations,
  type Run,
  recordedIntegrations,
} from '../src/core/integrations';
import {
  expectedChecksum,
  installChannel,
  releaseAsset,
  replaceBinary,
} from '../src/core/self-update';
import { checkVersion, newer, updateReminder } from '../src/core/version-check';
import { fixture } from './helpers';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'rigshelf-guide-'));
  cleanup.push(() => rm(path, { recursive: true, force: true }));
  return path;
}

const release = (tag: string) =>
  (async () => Response.json({ tag_name: tag })) as unknown as typeof fetch;

test('compares release versions numerically', () => {
  expect(newer('0.10.0', '0.9.9')).toBe(true);
  expect(newer('v1.0.0', '0.9.0')).toBe(true);
  expect(newer('0.1.0', '0.1.0')).toBe(false);
  expect(newer('0.0.9', '0.1.0')).toBe(false);
  expect(newer('latest', '0.1.0')).toBe(false);
});

test('checks for a release once a day and honours the opt-out', async () => {
  const directory = await folder();
  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return Response.json({ tag_name: 'v99.0.0' });
  }) as unknown as typeof fetch;
  const environment = {};
  expect(await checkVersion(directory, { fetcher, environment, now: 1 })).toBe('99.0.0');
  expect(await checkVersion(directory, { fetcher, environment, now: 2 })).toBe('99.0.0');
  expect(calls).toBe(1);
  await checkVersion(directory, { fetcher, environment, now: 2, force: true });
  expect(calls).toBe(2);
  await checkVersion(directory, {
    fetcher,
    environment: { RIGSHELF_NO_UPDATE_CHECK: '1' },
    force: true,
  });
  expect(calls).toBe(2);
  const previous = process.env.RIGSHELF_NO_UPDATE_CHECK;
  delete process.env.RIGSHELF_NO_UPDATE_CHECK;
  expect(await updateReminder(directory)).toBe('99.0.0');
  if (previous !== undefined) process.env.RIGSHELF_NO_UPDATE_CHECK = previous;
});

test('keeps the last known version when GitHub cannot be reached', async () => {
  const directory = await folder();
  await checkVersion(directory, { fetcher: release('v2.0.0'), environment: {}, now: 1 });
  const offline = (async () => {
    throw new Error('offline');
  }) as unknown as typeof fetch;
  expect(await checkVersion(directory, { fetcher: offline, environment: {}, force: true })).toBe(
    '2.0.0',
  );
});

test('recognises how Rigshelf was installed', async () => {
  expect(
    await installChannel('/$bunfs/root/rigshelf', '/opt/homebrew/Caskroom/rigshelf/0.1.0/rigshelf'),
  ).toBe('brew');
  expect(await installChannel('/$bunfs/root/rigshelf', '/nowhere/bin/rigshelf')).toBe('binary');
  expect(
    await installChannel('/tmp/x/node_modules/@doguyilmaz/rigshelf/dist/cli.js', '/bin/bun'),
  ).toBe('npm');
  expect(await installChannel('/work/rigshelf/src/cli.ts', '/bin/bun')).toBe('source');
});

test('names release archives like the release workflow', () => {
  expect(releaseAsset('1.2.3', 'darwin', 'arm64')).toBe('rigshelf_1.2.3_darwin_arm64.tar.gz');
  expect(releaseAsset('1.2.3', 'linux', 'x64')).toBe('rigshelf_1.2.3_linux_amd64.tar.gz');
  expect(() => releaseAsset('1.2.3', 'win32', 'x64')).toThrow('Windows');
  const sum = 'a'.repeat(64);
  expect(
    expectedChecksum(
      `${sum}  rigshelf_1.2.3_linux_amd64.tar.gz\n`,
      'rigshelf_1.2.3_linux_amd64.tar.gz',
    ),
  ).toBe(sum);
  expect(() =>
    expectedChecksum(`${sum}  other.tar.gz\n`, 'rigshelf_1.2.3_linux_amd64.tar.gz'),
  ).toThrow('does not list');
});

async function releaseFiles(version: string) {
  const work = await folder();
  const binary = join(work, 'rigshelf');
  await writeFile(binary, `#!/bin/sh\necho "Rigshelf ${version}"\n`);
  await chmod(binary, 0o755);
  const asset = releaseAsset(version);
  const archive = join(work, asset);
  await Bun.spawn(['tar', '-C', work, '-czf', archive, 'rigshelf']).exited;
  const bytes = await readFile(archive);
  return { asset, bytes, sum: createHash('sha256').update(bytes).digest('hex') };
}

function serving(files: Record<string, Blob | string>): typeof fetch {
  return (async (url: string) => {
    const name = url.split('/').pop() ?? '';
    const body = files[name];
    return body === undefined ? new Response('missing', { status: 404 }) : new Response(body);
  }) as unknown as typeof fetch;
}

test('replaces the binary only after the checksum and version match', async () => {
  const { asset, bytes, sum } = await releaseFiles('9.9.9');
  const install = await folder();
  const executable = join(install, 'rigshelf');
  await writeFile(executable, 'old');
  const wrong = serving({
    'checksums.txt': `${'0'.repeat(64)}  ${asset}\n`,
    [asset]: new Blob([bytes]),
  });
  await expect(replaceBinary('9.9.9', { executable, fetcher: wrong })).rejects.toThrow(
    'does not match',
  );
  expect(await readFile(executable, 'utf8')).toBe('old');
  const mislabelled = serving({
    'checksums.txt': `${sum}  ${asset}\n`,
    [asset]: new Blob([bytes]),
  });
  await expect(replaceBinary('9.9.8', { executable, fetcher: mislabelled })).rejects.toThrow();
  expect(await readFile(executable, 'utf8')).toBe('old');
  const right = serving({ 'checksums.txt': `${sum}  ${asset}\n`, [asset]: new Blob([bytes]) });
  await replaceBinary('9.9.9', { executable, fetcher: right });
  expect(await readFile(executable, 'utf8')).toContain('Rigshelf 9.9.9');
});

function fakeAgent(connected: Set<string>, failing = new Set<string>()) {
  const calls: string[][] = [];
  const run: Run = async (argv) => {
    calls.push(argv);
    const line = argv.join(' ');
    if ([...failing].some((part) => line.includes(part))) return { code: 1, stdout: '' };
    if (line.endsWith('plugin list --json'))
      return {
        code: 0,
        stdout: JSON.stringify(connected.has('claude') ? [{ id: 'rigshelf@rigshelf' }] : []),
      };
    if (line.endsWith('mcp list --json'))
      return {
        code: 0,
        stdout: JSON.stringify(
          connected.has('codex') ? [{ name: 'rigshelf' }] : [{ name: 'other' }],
        ),
      };
    return { code: 0, stdout: '' };
  };
  return { run, calls };
}

const claude = integrations.find((item) => item.agent === 'claude');
const codex = integrations.find((item) => item.agent === 'codex');
if (!claude || !codex) throw new Error('integrations missing');

test('reads whether an agent already has Rigshelf', async () => {
  const present = () => '/bin/agent';
  expect(await integrationState(claude, fakeAgent(new Set(['claude'])).run, present)).toBe(
    'connected',
  );
  expect(await integrationState(codex, fakeAgent(new Set()).run, present)).toBe('missing');
  expect(await integrationState(codex, fakeAgent(new Set()).run, () => null)).toBe('no-cli');
});

test('connects through the agent CLI and records only what it connected', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const agent = fakeAgent(new Set(), new Set(['marketplace add']));
  await connectIntegration(data.store, claude, agent.run);
  expect(agent.calls.map((argv) => argv.slice(-3).join(' '))).toEqual([
    'marketplace add doguyilmaz/rigshelf',
    'plugin install rigshelf@rigshelf',
  ]);
  expect(recordedIntegrations(data.store).map((record) => record.id)).toEqual(['claude']);
  const failing = fakeAgent(new Set(), new Set(['mcp add']));
  await expect(connectIntegration(data.store, codex, failing.run)).rejects.toThrow('failed');
  expect(recordedIntegrations(data.store).map((record) => record.id)).toEqual(['claude']);
});
