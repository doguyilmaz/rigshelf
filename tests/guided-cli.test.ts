import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  connectAgent,
  connectIntegration,
  integrationScope,
  integrationState,
  integrationStatuses,
  integrations,
  type Run,
  recordedIntegrations,
  refreshIntegration,
  unreadableAdvice,
} from '../src/core/integrations';
import {
  binaryFromArchive,
  expectedChecksum,
  installChannel,
  releaseAsset,
  replaceBinary,
} from '../src/core/self-update';
import { checkVersion, newer, updateReminder } from '../src/core/version-check';
import { runInit, runUpdate } from '../src/guide-cli';
import { VERSION } from '../src/version';
import { fixture } from './helpers';

const cleanup: (() => Promise<void>)[] = [];
const terminal = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
beforeAll(() => {
  Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
});
afterAll(() => {
  if (terminal) Object.defineProperty(process.stdin, 'isTTY', terminal);
  else delete (process.stdin as { isTTY?: boolean }).isTTY;
});
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'rigshelf-guide-'));
  cleanup.push(() => rm(path, { recursive: true, force: true }));
  return path;
}

/** macOS tar adds `._` metadata entries unless told not to; release archives are built on Linux. */
const tar = (argv: string[]) => Bun.spawn(argv, { env: { ...process.env, COPYFILE_DISABLE: '1' } });

const release = (tag: string) =>
  (async () => Response.json({ tag_name: tag })) as unknown as typeof fetch;

test('both marketplaces distribute the CLI release with its Skill, MCP and hook', async () => {
  const manifest = await Bun.file('plugin/plugin.json').json();
  const claudeMarket = await Bun.file('.claude-plugin/marketplace.json').json();
  const codexMarket = await Bun.file('.agents/plugins/marketplace.json').json();
  expect(manifest.version).toBe(VERSION);
  expect(claudeMarket.plugins).toContainEqual(
    expect.objectContaining({
      name: manifest.name,
      source: './plugin',
      version: VERSION,
    }),
  );
  expect(codexMarket.plugins).toContainEqual(
    expect.objectContaining({
      name: manifest.name,
      source: { source: 'local', path: './plugin' },
    }),
  );
  for (const file of ['skills/rigshelf/SKILL.md', '.mcp.json', 'hooks/hooks.json']) {
    expect(await Bun.file(join('plugin', file)).exists()).toBe(true);
  }
});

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
  expect(
    await checkVersion(directory, {
      fetcher,
      environment: { RIGSHELF_NO_UPDATE_CHECK: '1' },
      force: true,
    }),
  ).toBeUndefined();
  expect(calls).toBe(2);
  expect(await updateReminder(directory, {})).toBe('99.0.0');
  expect(await updateReminder(directory, { CI: 'true' })).toBeUndefined();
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
  expect(await installChannel('/work/~BUNdles/src/cli.ts', '/opt/bin/bun')).toBe('source');
  expect(await installChannel('B:/~BUN/root/rigshelf.exe', 'C:/rigshelf.exe', 'win32')).toBe(
    'windows',
  );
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

async function releaseFiles(version: string, reports = version) {
  const work = await folder();
  const binary = join(work, 'rigshelf');
  await writeFile(binary, `#!/bin/sh\necho "Rigshelf ${reports}"\n`);
  await chmod(binary, 0o755);
  const asset = releaseAsset(version);
  const archive = join(work, asset);
  await tar(['tar', '-C', work, '-czf', archive, 'rigshelf']).exited;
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
  const lying = await releaseFiles('9.9.9', '1.0.0');
  const mislabelled = serving({
    'checksums.txt': `${lying.sum}  ${asset}\n`,
    [asset]: new Blob([lying.bytes]),
  });
  await expect(replaceBinary('9.9.9', { executable, fetcher: mislabelled })).rejects.toThrow(
    'reported "Rigshelf 1.0.0"',
  );
  expect(await readFile(executable, 'utf8')).toBe('old');
  const right = serving({ 'checksums.txt': `${sum}  ${asset}\n`, [asset]: new Blob([bytes]) });
  await replaceBinary('9.9.9', { executable, fetcher: right });
  expect(await readFile(executable, 'utf8')).toContain('Rigshelf 9.9.9');
});

test('takes only the one regular rigshelf file out of a release archive', async () => {
  const work = await folder();
  await writeFile(join(work, 'target'), 'secret');
  await symlink(join(work, 'target'), join(work, 'rigshelf'));
  await tar(['tar', '-C', work, '-czf', join(work, 'link.tar.gz'), 'rigshelf']).exited;
  expect(() => binaryFromArchive(new Uint8Array(readFileSync(join(work, 'link.tar.gz'))))).toThrow(
    'unexpected entry',
  );
  await writeFile(join(work, 'extra'), 'x');
  await rm(join(work, 'rigshelf'));
  await writeFile(join(work, 'rigshelf'), 'binary');
  await tar(['tar', '-C', work, '-czf', join(work, 'two.tar.gz'), 'rigshelf', 'extra']).exited;
  expect(() => binaryFromArchive(new Uint8Array(readFileSync(join(work, 'two.tar.gz'))))).toThrow(
    'unexpected entry',
  );
  await tar(['tar', '-C', work, '-czf', join(work, 'one.tar.gz'), 'rigshelf']).exited;
  expect(
    new TextDecoder().decode(
      binaryFromArchive(new Uint8Array(readFileSync(join(work, 'one.tar.gz')))),
    ),
  ).toBe('binary');
});

test('the version cache replaces a link instead of writing through it', async () => {
  const directory = await folder();
  const victim = join(directory, 'victim');
  await writeFile(victim, 'keep');
  await symlink(victim, join(directory, 'version-check.json'));
  await checkVersion(directory, { fetcher: release('v3.0.0'), environment: {}, force: true });
  expect(await readFile(victim, 'utf8')).toBe('keep');
});

function fakeAgent(
  connected: Set<string>,
  failing = new Set<string>(),
  marketplaces: { name: string; repo: string }[] = [],
  installPath?: string,
) {
  const calls: string[][] = [];
  const run: Run = async (argv) => {
    calls.push(argv);
    const line = argv.join(' ');
    if ([...failing].some((part) => line.includes(part))) return { code: 1, stdout: '' };
    if (line.endsWith('plugin install rigshelf@rigshelf')) connected.add('claude');
    if (line.includes('mcp add rigshelf')) connected.add('codex');
    if (line.endsWith('marketplace list --json'))
      return {
        code: 0,
        stdout: JSON.stringify(marketplaces.map((item) => ({ ...item, source: 'github' }))),
      };
    if (line.endsWith('plugin list --json'))
      return {
        code: 0,
        stdout: JSON.stringify(
          connected.has('claude')
            ? [{ id: 'rigshelf@rigshelf', enabled: true, scope: 'user', installPath }]
            : [],
        ),
      };
    if (line.endsWith('mcp list --json'))
      return {
        code: 0,
        stdout: JSON.stringify(
          connected.has('codex')
            ? [
                {
                  name: 'rigshelf',
                  enabled: true,
                  transport: { type: 'stdio', command: 'rigshelf', args: ['mcp'] },
                },
              ]
            : [{ name: 'other' }],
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
    'unknown',
  );
  expect(await integrationState(codex, fakeAgent(new Set()).run, present)).toBe('missing');
  expect(await integrationState(codex, fakeAgent(new Set()).run, () => null)).toBe('no-cli');
  const broken = fakeAgent(new Set(), new Set(['mcp list']));
  expect(await integrationState(codex, broken.run, present)).toBe('unknown');
  const garbled: Run = async () => ({ code: 0, stdout: 'not json' });
  expect(await integrationState(codex, garbled, present)).toBe('unknown');
  const disabled: Run = async () => ({
    code: 0,
    stdout: JSON.stringify([{ name: 'rigshelf', enabled: false }]),
  });
  expect(await integrationState(codex, disabled, present)).toBe('unknown');
});

test('an unrelated server named rigshelf or an unreadable list never authorizes a new connection', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  for (const list of [
    [{ name: 'rigshelf', transport: { type: 'stdio', command: 'other', args: ['mcp'] } }],
    [{}],
    [null],
  ]) {
    const calls: string[][] = [];
    const run: Run = async (argv) => {
      calls.push(argv);
      return { code: 0, stdout: JSON.stringify(list) };
    };
    await expect(connectAgent(data.store, 'codex', run, () => 'codex')).rejects.toThrow(
      'Could not read',
    );
    expect(calls.some((argv) => argv.includes('add'))).toBe(false);
    expect(recordedIntegrations(data.store)).toEqual([]);
  }
});

test('a connection is scoped to the config folder the agent uses', () => {
  const scope = (environment: NodeJS.ProcessEnv) =>
    integrationScope(codex, { PATH: '', ...environment });
  expect(scope({ HOME: '/home/a' })).not.toBe(scope({ HOME: '/home/b' }));
  expect(scope({ HOME: '/home/a' })).toBe(scope({ HOME: '/home/a', CODEX_HOME: '/home/a/.codex' }));
  expect(scope({ HOME: '/home/a', CODEX_HOME: '/elsewhere' })).not.toBe(scope({ HOME: '/home/a' }));
});

test('names a config folder override that points nowhere', () => {
  expect(unreadableAdvice(codex, { CODEX_HOME: '/nonexistent/rigshelf-test' })).toContain(
    'CODEX_HOME points to a folder that does not exist',
  );
  expect(unreadableAdvice(codex, {})).toContain('runs and is signed in');
});

test('reads Kiro from its exit code and error text', async () => {
  const kiro = integrations.find((item) => item.agent === 'kiro');
  if (!kiro) throw new Error('kiro missing');
  const present = () => '/bin/kiro-cli';
  const answer =
    (code: number, stderr = ''): Run =>
    async () => ({ code, stdout: '', stderr });
  expect(await integrationState(kiro, answer(0), present)).toBe('connected');
  expect(
    await integrationState(kiro, answer(1, 'No MCP server named rigshelf found'), present),
  ).toBe('missing');
  expect(await integrationState(kiro, answer(1, 'Not logged in'), present)).toBe('unknown');
});

test('a failed marketplace step stops unless the Rigshelf marketplace is already there', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const other = fakeAgent(new Set(), new Set(['marketplace add']), [
    { name: 'rigshelf', repo: 'someone/else' },
  ]);
  await expect(connectIntegration(data.store, claude, other.run)).rejects.toThrow('failed');
  expect(
    other.calls.some((argv) => argv.join(' ').endsWith('plugin install rigshelf@rigshelf')),
  ).toBe(false);
  expect(recordedIntegrations(data.store)).toEqual([]);
});

async function installedPlugin() {
  const data = await fixture();
  const saved = process.env.CLAUDE_CONFIG_DIR;
  cleanup.push(async () => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
    await data.cleanup();
  });
  process.env.CLAUDE_CONFIG_DIR = data.home;
  const cache = join(data.home, 'plugins/cache/rigshelf/rigshelf/1.0.0');
  const source = join(data.home, 'plugins/marketplaces/rigshelf/plugin');
  for (const file of ['plugin.json', '.mcp.json', 'skills/rigshelf/SKILL.md']) {
    await mkdir(dirname(join(source, file)), { recursive: true });
    await writeFile(join(source, file), file);
  }
  await cp(source, cache, { recursive: true });
  await mkdir(join(cache, '.in_use'));
  const marketplace = { name: 'rigshelf', repo: claude!.install[0]!.at(-1)! };
  const failing = new Set<string>();
  const agent = fakeAgent(new Set(), failing, [marketplace], cache);
  return { ...data, cache, source, marketplace, failing, agent };
}

test('a failed refresh is reported, not shown as refreshed', async () => {
  const { store, agent, failing } = await installedPlugin();
  await connectIntegration(store, claude, agent.run);
  failing.add('plugin update');
  await expect(refreshIntegration(store, claude, agent.run)).rejects.toThrow('failed');
});

test('a same-version plugin update must restore both files before reporting success', async () => {
  const { store, agent, cache, source } = await installedPlugin();
  await connectIntegration(store, claude, agent.run);
  const present = (command: string) => (command === 'claude' ? 'claude' : null);
  await rm(join(cache, '.mcp.json'));
  await rm(join(cache, 'skills/rigshelf/SKILL.md'));
  expect((await integrationStatuses(store, agent.run, present))[0]).toMatchObject({
    state: 'incomplete',
    managed: true,
    command: 'rigshelf update',
  });
  let attempts = 0;
  const run: Run = async (argv) => {
    if (argv.join(' ').includes('plugin update') && ++attempts === 2)
      await cp(source, cache, { recursive: true, force: false, errorOnExist: true });
    return agent.run(argv);
  };
  const backup = await refreshIntegration(store, claude, run);
  expect(attempts).toBe(2);
  expect(await readFile(join(backup!, 'plugin.json'), 'utf8')).toBe('plugin.json');
  expect(await integrationState(claude, run, present)).toBe('connected');
});

test('a no-op rebuild restores the previous folder and refuses local changes or links', async () => {
  const { store, agent, cache, source } = await installedPlugin();
  await connectIntegration(store, claude, agent.run);
  await rm(join(cache, '.mcp.json'));
  await expect(refreshIntegration(store, claude, agent.run)).rejects.toThrow(
    'Restored the previous',
  );
  expect(await readFile(join(cache, 'plugin.json'), 'utf8')).toBe('plugin.json');
  await writeFile(join(cache, 'plugin.json'), 'local edit');
  await expect(refreshIntegration(store, claude, agent.run)).rejects.toThrow(
    'Review them manually',
  );
  expect(await readFile(join(cache, 'plugin.json'), 'utf8')).toBe('local edit');
  await symlink(join(source, '.mcp.json'), join(cache, '.mcp.json'));
  expect(await integrationState(claude, agent.run, () => 'claude')).toBe('unknown');
});

test('external installations and changed marketplaces cannot trigger a cache rebuild', async () => {
  const { store, agent, cache, marketplace } = await installedPlugin();
  await expect(refreshIntegration(store, claude, agent.run)).rejects.toThrow('not managed');
  expect(agent.calls).toHaveLength(0);
  await connectIntegration(store, claude, agent.run);
  marketplace.repo = 'elsewhere/plugin';
  await rm(join(cache, '.mcp.json'));
  await expect(refreshIntegration(store, claude, agent.run)).rejects.toThrow(
    'verify the Rigshelf marketplace',
  );
  expect(agent.calls.some((argv) => argv.includes('update'))).toBe(false);
  for (const item of recordedIntegrations(store)) store.remove('integration', item.id);
  const present = (cmd: string) => (cmd === 'claude' ? cmd : null);
  expect((await integrationStatuses(store, agent.run, present))[0]).toMatchObject({
    state: 'incomplete',
    managed: false,
    command: 'claude plugin list',
  });
  await expect(connectAgent(store, 'claude', agent.run, present)).rejects.toThrow(
    'files are missing',
  );
});

test('connects through the agent CLI and records only what it connected', async () => {
  const data = await installedPlugin();
  const { agent } = data;
  data.failing.add('marketplace add');
  await connectIntegration(data.store, claude, agent.run);
  expect(agent.calls.map((argv) => argv.slice(-3).join(' '))).toEqual([
    'marketplace add doguyilmaz/rigshelf',
    'marketplace list --json',
    'plugin install rigshelf@rigshelf',
    'plugin list --json',
  ]);
  expect(recordedIntegrations(data.store).map((record) => record.agent)).toEqual(['claude']);
  const failing = fakeAgent(new Set(), new Set(['mcp add']));
  await expect(connectIntegration(data.store, codex, failing.run)).rejects.toThrow('failed');
  expect(recordedIntegrations(data.store).map((record) => record.agent)).toEqual(['claude']);
});

test('init and update write only with consent, and update restores only what init connected', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const saved = process.env.RIGSHELF_NO_UPDATE_CHECK;
  process.env.RIGSHELF_NO_UPDATE_CHECK = '1';
  const present = () => '/bin/agent';
  const adds = (calls: string[][]) => calls.filter((argv) => argv.includes('add')).length;
  try {
    const connected = new Set<string>();
    const agent = fakeAgent(connected);
    await runInit(data.store, { agents: 'codex' }, agent.run, present);
    expect(adds(agent.calls)).toBe(0);
    expect(recordedIntegrations(data.store)).toEqual([]);
    let skillChecks = 0;
    const skills = async (): Promise<never> => {
      skillChecks++;
      throw new Error('offline');
    };
    await runUpdate(data.store, { skills }, agent.run, present);
    expect(adds(agent.calls)).toBe(0);
    expect(skillChecks).toBe(1);
    expect(process.exitCode).toBeFalsy();

    await runInit(data.store, { agents: 'codex', yes: true }, agent.run, present);
    expect(connected.has('codex')).toBe(true);
    expect(recordedIntegrations(data.store).map((record) => record.agent)).toEqual(['codex']);

    connected.delete('codex');
    const unreadable = fakeAgent(connected, new Set(['mcp list']));
    await runUpdate(data.store, {}, unreadable.run, present);
    expect(adds(unreadable.calls)).toBe(0);

    const unconfirmed = fakeAgent(connected);
    await runUpdate(data.store, {}, unconfirmed.run, present);
    expect(adds(unconfirmed.calls)).toBe(0);

    const restore = fakeAgent(connected);
    await runUpdate(data.store, { yes: true }, restore.run, present);
    expect(adds(restore.calls)).toBe(1);
    expect(connected.has('codex')).toBe(true);

    const [record] = recordedIntegrations(data.store);
    if (!record) throw new Error('record missing');
    data.store.put('integration', { ...record, scope: 'another-account|' });
    connected.delete('codex');
    const elsewhere = fakeAgent(connected);
    await runUpdate(data.store, { yes: true }, elsewhere.run, present);
    expect(adds(elsewhere.calls)).toBe(0);
  } finally {
    if (saved === undefined) delete process.env.RIGSHELF_NO_UPDATE_CHECK;
    else process.env.RIGSHELF_NO_UPDATE_CHECK = saved;
    process.exitCode = 0;
  }
});

test('update applies waiting Skill updates only with consent, and reports what failed', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const saved = process.env.RIGSHELF_NO_UPDATE_CHECK;
  process.env.RIGSHELF_NO_UPDATE_CHECK = '1';
  try {
    let applied = 0;
    let failures: { path: string; error: string }[] = [];
    const skills = async () => ({
      sources: 0,
      failed: 0,
      skillFailures: 0,
      applied: 0,
      applyFailed: [] as { path: string; error: string }[],
      updates: 2,
      edited: 0,
      apply: async () => {
        applied++;
        return { receipt: failures.length ? undefined : 'receipt-1', updated: 2, failed: failures };
      },
    });
    const idle = fakeAgent(new Set());
    await runUpdate(data.store, { skills }, idle.run, () => null);
    expect(applied).toBe(0);
    await runUpdate(data.store, { skills, yes: true }, idle.run, () => null);
    expect(applied).toBe(1);
    expect(process.exitCode).toBeFalsy();
    failures = [{ path: '/project/.claude/skills/demo', error: 'changed on disk' }];
    await runUpdate(data.store, { skills, yes: true }, idle.run, () => null);
    expect(process.exitCode).toBe(1);
  } finally {
    if (saved === undefined) delete process.env.RIGSHELF_NO_UPDATE_CHECK;
    else process.env.RIGSHELF_NO_UPDATE_CHECK = saved;
    process.exitCode = 0;
  }
});

test('update reports auto-applied Skill updates even when no source was reachable', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const saved = process.env.RIGSHELF_NO_UPDATE_CHECK;
  process.env.RIGSHELF_NO_UPDATE_CHECK = '1';
  const written: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    const skills = async () => ({
      sources: 2,
      failed: 2,
      skillFailures: 0,
      applied: 1,
      appliedReceipt: 'receipt-auto',
      applyFailed: [] as { path: string; error: string }[],
      updates: 0,
      edited: 0,
      apply: async () => ({ updated: 0, failed: [] }),
    });
    await runUpdate(data.store, { skills }, fakeAgent(new Set()).run, () => null);
  } finally {
    process.stderr.write = write;
    if (saved === undefined) delete process.env.RIGSHELF_NO_UPDATE_CHECK;
    else process.env.RIGSHELF_NO_UPDATE_CHECK = saved;
  }
  const output = written.join('');
  expect(output).toContain('Could not reach any library source');
  expect(output).toContain('Applied 1 Skill update by your auto policy');
  expect(output).toContain('rigshelf update-undo receipt-auto');
});

test('the workbench lists agents and connects one only when asked', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const connected = new Set<string>();
  const agent = fakeAgent(connected);
  const onlyCodex = (command: string) => (command === 'codex' ? '/bin/codex' : null);
  const before = await integrationStatuses(data.store, agent.run, onlyCodex);
  expect(before.find((item) => item.agent === 'codex')).toMatchObject({
    state: 'missing',
    managed: false,
  });
  expect(before.find((item) => item.agent === 'claude')?.state).toBe('no-cli');
  expect(agent.calls.some((argv) => argv.includes('add'))).toBe(false);
  const after = await connectAgent(data.store, 'codex', agent.run, onlyCodex);
  expect(after).toMatchObject({ state: 'connected', managed: true });
  await expect(connectAgent(data.store, 'claude', agent.run, onlyCodex)).rejects.toThrow(
    'not installed',
  );
  await expect(connectAgent(data.store, 'opencode', agent.run, onlyCodex)).rejects.toThrow(
    'cannot connect',
  );
});

test('two connect requests for the same agent share one run', async () => {
  const data = await fixture();
  cleanup.push(data.cleanup);
  const agent = fakeAgent(new Set());
  const onlyCodex = (command: string) => (command === 'codex' ? '/bin/codex' : null);
  const [first, second] = await Promise.all([
    connectAgent(data.store, 'codex', agent.run, onlyCodex),
    connectAgent(data.store, 'codex', agent.run, onlyCodex),
  ]);
  expect(first).toEqual(second);
  expect(agent.calls.filter((argv) => argv.includes('add'))).toHaveLength(1);
});
