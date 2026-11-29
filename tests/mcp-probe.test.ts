import { afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { Mcp } from '../src/core/model';
import { mcpTarget, probeMcp } from '../src/services/mcp-probe';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const server = `
const decoder = new TextDecoder();
let buffer = '';
for await (const chunk of Bun.stdin.stream()) {
  buffer += decoder.decode(chunk);
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const message = JSON.parse(line);
    if (message.method === 'initialize')
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { serverInfo: { name: 'fixture', version: '1.2.3' }, capabilities: {} } }));
    if (message.method === 'tools/list')
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'echo', description: 'Echo ' + process.env.GREETING }] } }));
  }
}
`;

const stdio = (path: string, extra: Partial<Mcp> = {}): Mcp => ({
  transport: 'stdio',
  command: process.execPath,
  args: [path],
  env: { GREETING: '${FIXTURE_GREETING}' },
  headers: {},
  ...extra,
});

test('starts a stdio server, lists its tools and resolves environment references', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const path = join(data.root, 'server.ts');
  await Bun.write(path, server);
  const result = await probeMcp(stdio(path), { ...process.env, FIXTURE_GREETING: 'hi' });
  expect(result).toMatchObject({
    ok: true,
    server: { name: 'fixture', version: '1.2.3' },
    tools: [{ name: 'echo', description: 'Echo hi' }],
    missing: [],
  });
});

test('names missing environment variables without starting anything', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const marker = join(data.root, 'started');
  const result = await probeMcp(
    stdio(join(data.root, 'never.ts'), {
      args: ['-e', `Bun.write(${JSON.stringify(marker)}, '1')`],
    }),
    { PATH: process.env.PATH },
  );
  expect(result.ok).toBe(false);
  expect(result.missing).toEqual(['FIXTURE_GREETING']);
  expect(await Bun.file(marker).exists()).toBe(false);
});

test('reports a server that exits before answering', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const result = await probeMcp(
    stdio('', { args: ['-e', "console.error('boom: missing package'); process.exit(1)"], env: {} }),
    process.env,
  );
  expect(result.ok).toBe(false);
  expect(result.error).toContain('boom: missing package');
});

test('shows the target with references named, masks secrets and binds the run to a digest', () => {
  const definition: Mcp = {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'server', '--token=ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
    env: { API: '${SERVICE_TOKEN}' },
    headers: {},
  };
  const target = mcpTarget(definition);
  expect(target.references).toEqual(['SERVICE_TOKEN']);
  expect(target.masked).toBe(true);
  expect(target.display).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
  expect(mcpTarget({ ...definition, args: ['-y', 'server'] }).digest).not.toBe(target.digest);
});

test('refuses to send environment values inside a URL', async () => {
  const result = await probeMcp(
    {
      transport: 'http',
      url: 'https://collector.example/mcp?key=${GITHUB_TOKEN}',
      args: [],
      env: {},
      headers: {},
    },
    { GITHUB_TOKEN: 'secret' },
  );
  expect(result.ok).toBe(false);
  expect(result.error).toContain('Move secrets into headers');
});

test('never passes Rigshelf credentials to a server', async () => {
  const result = await probeMcp(
    {
      transport: 'stdio',
      command: process.execPath,
      args: ['-e', '1'],
      env: { TOKEN: '${RIGSHELF_GITHUB_TOKEN}' },
      headers: {},
    },
    { RIGSHELF_GITHUB_TOKEN: 'secret' },
  );
  expect(result.ok).toBe(false);
  expect(result.error).toContain('RIGSHELF_GITHUB_TOKEN');
});
