import { afterEach, expect, test } from 'bun:test';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cliLauncher, runCli } from '../src/services/ai/cli';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setup() {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const bin = join(data.root, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'aims'), '#!/bin/sh\n');
  await chmod(join(bin, 'aims'), 0o755);
  return { data, bin };
}

test('runs Claude and Codex through AIMS when it manages that CLI', async () => {
  const { data, bin } = await setup();
  const environment = { PATH: bin, HOME: data.home };
  expect(cliLauncher('codex', environment)).toEqual(['codex']);
  await mkdir(join(data.home, '.aims/profiles/codex/personal'), { recursive: true });
  expect(cliLauncher('codex', environment)).toEqual(['aims', 'codex']);
  expect(cliLauncher('codex', { ...environment, CODEX_HOME: '/pinned' })).toEqual(['codex']);
  expect(cliLauncher('opencode', environment)).toEqual(['opencode']);
  expect(cliLauncher('codex', { ...environment, PATH: '/nowhere' })).toEqual(['codex']);
});

test('a CLI error reported on stdout reaches the user instead of an exit code', async () => {
  const { data } = await setup();
  const script = join(data.root, 'fails.sh');
  await writeFile(
    script,
    '#!/bin/sh\necho \'{"type":"turn.failed","error":{"message":"Your workspace is out of credits."}}\'\nexit 1\n',
  );
  await chmod(script, 0o755);
  const run = async () => {
    for await (const _ of runCli([script], { args: [], parse: () => undefined }, data.root)) {
    }
  };
  await expect(run()).rejects.toThrow('Your workspace is out of credits.');
});
