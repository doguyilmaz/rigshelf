import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { randomInt } from 'node:crypto';
import { createMcpEntry } from '../src/core/entries';
import { createCustomSkill } from '../src/core/ingest';
import type { DocumentLocation, Preset, Source } from '../src/core/model';
import { savePluginReference } from '../src/core/plugin-records';
import { scan } from '../src/core/scanner';
import type { Store } from '../src/core/store';
import type { AiDriver } from '../src/platform/ai-runner';
import type { DirectoryPickerDriver } from '../src/platform/folder-picker';
import { startServer } from '../src/server';
import { fixture, freePort, sampleSkill } from './helpers';

const cleanup: (() => Promise<void>)[] = [];
const MAX_PORT_ATTEMPTS = 5;
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

function fixtureServer(store: Store, chooseDirectory?: DirectoryPickerDriver, aiDriver?: AiDriver) {
  for (let attempt = 0; attempt < MAX_PORT_ATTEMPTS; attempt++) {
    const port = randomInt(48000, 59000);
    try {
      return { server: startServer(store, port, { chooseDirectory, aiDriver }), port };
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EADDRINUSE')
        throw error;
    }
  }
  throw new Error('No available HTTP fixture port after bounded retries.');
}

async function serverFixture(chooseDirectory?: DirectoryPickerDriver, aiDriver?: AiDriver) {
  const value = await fixture();
  cleanup.push(() => value.cleanup());
  const { server, port } = fixtureServer(value.store, chooseDirectory, aiDriver);
  cleanup.unshift(async () => {
    await server.stop(true);
  });
  const base = `http://127.0.0.1:${port}`;
  const html = await (await fetch(base)).text();
  const token = new URLSearchParams(new URL(server.accessUrl).hash.slice(1)).get('access');
  if (!token) throw new Error('No private access token');
  expect(html).not.toContain(token);
  return { ...value, base, token, server };
}

test('a missing interface chunk returns 404 instead of serving HTML as JavaScript', async () => {
  const data = await serverFixture();
  const response = await fetch(`${data.base}/assets/missing-fixture-chunk.js`);
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).not.toContain('text/html');
  expect(await response.text()).not.toContain('<html');
  expect(data.store.planSummaries()).toEqual([]);
});

test('definition collisions and stale checked edits report HTTP 409 without returning the newer body or accepting unchecked fallbacks', async () => {
  const data = await serverFixture();
  const preset = data.store.get<Preset>('preset', 'expo')!;
  const headers = { 'x-rigshelf-token': data.token, 'content-type': 'application/json' };
  const duplicate = await fetch(`${data.base}/api/v2/presets`, {
    method: 'POST',
    headers,
    body: JSON.stringify(preset),
  });
  expect(duplicate.status).toBe(409);
  const newer = { ...preset, description: 'Newer private fixture definition.' };
  data.store.put('preset', newer);
  const stale = await fetch(`${data.base}/api/v2/presets/${preset.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ value: preset, expected: preset }),
  });
  expect(stale.status).toBe(409);
  expect(await stale.text()).not.toContain(newer.description);
  const invalid = await fetch(`${data.base}/api/v2/presets/${preset.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ value: preset, expected: null }),
  });
  expect(invalid.status).toBe(400);
  expect(data.store.get('preset', preset.id)).toEqual(newer);
  expect(data.store.planSummaries()).toEqual([]);
  expect(data.store.list('approval')).toEqual([]);
});

test('forced socket shutdown still drains an in-flight source mutation after its client disconnects', async () => {
  const data = await serverFixture();
  const actualFetch = globalThis.fetch;
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const began = new Promise<void>((resolve) => {
    entered = resolve;
  });
  spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.hostname !== 'api.github.com')
          throw new Error('Unexpected fixture network request.');
        entered();
        await gate;
        if (url.pathname.endsWith('/commits/HEAD')) return Response.json({ sha: 'c'.repeat(40) });
        if (url.pathname.includes('/git/trees/'))
          return Response.json({ tree: [], truncated: false });
        return Response.json({
          owner: { login: 'example' },
          license: { spdx_id: 'MIT' },
          archived: false,
          description: 'An isolated fixture.',
        });
      },
      { preconnect: actualFetch.preconnect },
    ),
  );
  let closing: Promise<void> | undefined;
  try {
    const pending = actualFetch(`${data.base}/api/v2/sources`, {
      method: 'POST',
      headers: { 'x-rigshelf-token': data.token, 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'example/shutdown-fixture', research: true }),
    }).catch(() => undefined);
    await began;
    let closed = false;
    closing = data.server.stop(true).then(() => {
      closed = true;
    });
    await pending;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(closed).toBe(false);
    release();
    await closing;
    const source = data.store
      .sources()
      .find((source) => source.url === 'https://github.com/example/shutdown-fixture') as Source;
    expect(source.latestRef).toBe('c'.repeat(40));
    expect(source.status).toBe('reachable');
    expect(source.skillCount).toBe(0);
    expect(data.store.planSummaries()).toEqual([]);
  } finally {
    release();
    try {
      await closing;
      await data.server.stop(true);
    } finally {
      mock.restore();
    }
  }
});

test('AI draft requests use private JSON authorization, return metadata-only status and never grant project authority', async () => {
  let calls = 0;
  const data = await serverFixture(undefined, async () => {
    calls++;
    return {
      summary: 'A fixture draft.',
      questions: [],
      draft: { kind: 'text', text: 'A formatted fixture note.' },
    };
  });
  const body = JSON.stringify({
    task: 'text',
    runner: 'claude',
    text: 'Format this fixture note.',
  });
  const url = `${data.base}/api/v2/ai/drafts`;
  expect((await fetch(url, { method: 'POST', body })).status).toBe(403);
  const headers = { 'x-rigshelf-token': data.token, 'content-type': 'application/json' };
  expect(
    (
      await fetch(url, {
        method: 'POST',
        headers: { ...headers, origin: 'https://foreign.example' },
        body,
      })
    ).status,
  ).toBe(403);
  expect(calls).toBe(0);
  const response = await fetch(url, { method: 'POST', headers, body });
  expect(response.status).toBe(200);
  const job = (await response.json()) as { id: string };
  expect(job).not.toHaveProperty('request');
  expect(job).not.toHaveProperty('prompt');
  const status = (await (await fetch(`${url}/${job.id}`, { headers })).json()) as { state: string };
  expect(['running', 'ready']).toContain(status.state);
  expect(calls).toBe(1);
  expect(data.store.planSummaries()).toEqual([]);
  expect(data.store.list('approval')).toEqual([]);
});

test('local HTTP rejects foreign origins and missing tokens, while the app session can read its catalog', async () => {
  const { base, token } = await serverFixture();
  expect((await fetch(`${base}/api/state`)).status).toBe(403);
  expect(
    (
      await fetch(`${base}/api/state`, {
        headers: { 'x-rigshelf-token': token, origin: 'https://malicious.example' },
      })
    ).status,
  ).toBe(403);
  const response = await fetch(`${base}/api/state`, { headers: { 'x-rigshelf-token': token } });
  expect(response.status).toBe(200);
  expect(response.headers.get('access-control-allow-origin')).toBeNull();
  expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect((await response.json()) as object).not.toHaveProperty('entries');
  const catalog = await fetch(`${base}/api/state/catalog`, {
    headers: { 'x-rigshelf-token': token },
  });
  const tag = catalog.headers.get('etag')!;
  expect(((await catalog.json()) as { entries: unknown[] }).entries).toEqual([]);
  const unchanged = await fetch(`${base}/api/state/catalog`, {
    headers: { 'x-rigshelf-token': token, 'if-none-match': tag },
  });
  expect(unchanged.status).toBe(304);
});

test('project browsing loads inventory on demand and counts unique assets across installed copies', async () => {
  const { base, token, store, project, home } = await serverFixture();
  const headers = { 'x-rigshelf-token': token };
  const selected = sampleSkill(store, 'selected-skill');
  const revision = createCustomSkill(store, {
    name: selected.name,
    description: selected.description,
    tags: [],
    body: 'A revised project workflow.',
  });
  const unrelated = sampleSkill(store, 'unrelated-skill');
  const location = (
    provider: string,
    scope: DocumentLocation['scope'],
    kind: DocumentLocation['kind'],
    relativePath: string,
  ): DocumentLocation => {
    const root = `${scope === 'global' ? home : project}/.${provider}`;
    const path = `${root}/${relativePath}`;
    return {
      id: path,
      path,
      sourcePath: path,
      canonicalPath: path,
      root,
      rootIdentity: 'fixture',
      relativePath,
      provider,
      scope,
      kind,
      readOnly: false,
    };
  };
  store.put('project', {
    id: 'example',
    name: 'Example',
    path: project,
    stacks: [],
    dependencies: [],
    documents: ['AGENTS.md'],
    providers: ['agents', 'claude-plugin'],
    aiFileLocations: [
      location('gemini', 'global', 'config', 'config.json'),
      location('claude', 'project', 'agent', 'agents/review.md'),
      location('claude', 'project', 'command', 'commands/review.md'),
      {
        ...location('kiro', 'project', 'agent', 'agents/review.md'),
        observedAs: [
          { provider: 'custom', scope: 'project', path: `${project}/review.md` },
          { provider: 'opencode', scope: 'project', path: `${project}/.opencode/agents/review.md` },
        ],
      },
    ],
  });
  for (const [provider, entry, projectId] of [
    ['claude', selected, 'example'],
    ['codex', revision, 'example'],
    ['other', unrelated, 'elsewhere'],
  ] as const) {
    store.installation({
      path: `${project}/${provider}`,
      provider,
      entryId: entry.id,
      projectId,
      scope: 'project',
      lastSeen: selected.updatedAt,
    });
  }
  const get = async (path: string) => {
    const response = await fetch(base + path, { headers });
    expect(response.status).toBe(200);
    return response.json();
  };
  expect((await get('/api/state/workspace')).projects[0]).not.toHaveProperty('documents');
  expect((await get('/api/state')).projects[0].documents).toEqual(['AGENTS.md']);
  expect((await get('/api/v2/project-counts')).example).toEqual({
    assets: 3,
    copies: 2,
    clients: ['claude', 'codex', 'kiro', 'opencode'],
  });
  expect((await get('/api/v2/assets?view=families&project=example')).total).toBe(3);
  const inventory = await get('/api/v2/projects/example/inventory');
  expect(inventory.project.documents).toEqual(['AGENTS.md']);
  expect(inventory.installations).toHaveLength(2);
  expect(inventory.entries.map((entry: { id: string }) => entry.id).sort()).toEqual(
    [selected.id, revision.id].sort(),
  );
  expect(inventory.entries[0]).not.toHaveProperty('body');
  store.installation({
    entryId: unrelated.id,
    projectId: 'example',
    provider: 'cline',
    path: `${project}/.cline/skills/unrelated-skill`,
    scope: 'project',
    lastSeen: unrelated.updatedAt,
  });
  expect((await get('/api/v2/project-counts')).example).toMatchObject({ assets: 4, copies: 3 });
  expect((await fetch(`${base}/api/v2/projects/absent/inventory`, { headers })).ok).toBe(false);
  const assets = await fetch(`${base}/api/state/assets`, {
    headers: { ...headers, 'accept-encoding': 'gzip' },
  });
  expect(assets.headers.get('content-encoding')).toBe('gzip');
  expect(await assets.json()).not.toHaveProperty('globalAiFiles');
  store.put('global-ai-inventory', { id: 'main', warnings: ['new warning'], files: [] });
  expect(
    (
      await fetch(`${base}/api/state/assets`, {
        headers: { ...headers, 'if-none-match': assets.headers.get('etag')! },
      })
    ).status,
  ).toBe(304);
});

test('the project-filtered Library discovers an ignored local Skill and its supporting file after scanning', async () => {
  const { base, token, store, project, home } = await serverFixture();
  const headers = { 'x-rigshelf-token': token };
  const search = async (projectId?: string) => {
    const query = new URLSearchParams({
      q: 'local-format-guide',
      kind: 'skill',
      provider: 'claude',
    });
    if (projectId) query.set('project', projectId);
    const result = await fetch(`${base}/api/v2/assets?${query}`, { headers });
    expect(result.status).toBe(200);
    return (await result.json()) as {
      total: number;
      items: { entryId: string; projectIds: string[] }[];
    };
  };
  await Bun.write(`${project}/package.json`, '{}');
  await Bun.write(`${project}/.gitignore`, '.claude/\n');
  const folder = `${project}/.claude/skills/local-format-guide`;
  await Bun.write(
    `${folder}/SKILL.md`,
    '---\nname: local-format-guide\ndescription: Format project notes.\n---\n\nRead references/style.md.',
  );
  await Bun.write(`${folder}/references/style.md`, 'Keep headings short.');
  expect(Bun.spawnSync(['git', 'init', '--quiet'], { cwd: project }).exitCode).toBe(0);
  const ignored = Bun.spawnSync(
    ['git', 'check-ignore', '--', '.claude/skills/local-format-guide/SKILL.md'],
    { cwd: project },
  );
  expect(ignored.exitCode).toBe(0);
  expect((await search()).total).toBe(0);
  await scan(store, { roots: [project], globals: false, home });
  const projectId = store.projects().find((item) => item.path === project)!.id;
  const first = await search(projectId);
  expect(first.total).toBe(1);
  expect(first.items[0].projectIds).toContain(projectId);
  const entryId = first.items[0].entryId;
  expect(store.fileMetadata(entryId).map((item) => item.path)).toContain('references/style.md');
  await scan(store, { roots: [project], globals: false, home });
  expect((await search(projectId)).items.map((item) => item.entryId)).toEqual([entryId]);
});

test('catalog revalidation returns a same-length edit and skips unrelated records', async () => {
  const { base, token, store } = await serverFixture();
  const entry = sampleSkill(store);
  const request = (tag: string) =>
    fetch(`${base}/api/state/catalog`, {
      headers: { 'x-rigshelf-token': token, 'if-none-match': tag },
    });
  const original = (await request('')).headers.get('etag')!;
  store.put('test-note', { id: 'only', value: 'unrelated' });
  expect((await request(original)).status).toBe(304);
  store.saveEntry({ ...entry, description: entry.description.toUpperCase() });
  const changed = await request(original);
  expect(changed.status).toBe(200);
  expect((await changed.json()).entries[0].description).toBe(entry.description.toUpperCase());
});

test('mutations require JSON and malformed input leaves the private store unchanged', async () => {
  const { base, token, store } = await serverFixture();
  const headers = { 'x-rigshelf-token': token };
  expect(
    (await fetch(`${base}/api/v2/custom`, { method: 'POST', headers, body: 'name=bad' })).status,
  ).toBe(415);
  const response = await fetch(`${base}/api/v2/custom`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'missing-content' }),
  });
  expect(response.status).toBe(400);
  expect(store.entries()).toHaveLength(0);
});

test('metadata and source content are returned as data and cannot change security response headers', async () => {
  const { base, token } = await serverFixture();
  const response = await fetch(`${base}/api/v2/custom`, {
    method: 'POST',
    headers: { 'x-rigshelf-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'xss-guide',
      description: '<img src=x onerror=alert(1)>',
      body: '<script>alert(1)</script>',
      tags: [],
    }),
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  const result = (await response.json()) as { body: string };
  expect(result.body).toContain('<script>');
});

test('native folder selection requires the private same-origin POST and does not scan or authorize the chosen project', async () => {
  const calls: string[] = [];
  const data = await serverFixture(async (initial) => {
    calls.push(initial);
    return initial;
  });
  const url = `${data.base}/api/pick-directory`;
  const body = JSON.stringify({ initialPath: data.project });
  const headers = { 'x-rigshelf-token': data.token, 'content-type': 'application/json' };
  expect((await fetch(url, { method: 'POST', body })).status).toBe(403);
  expect(
    (
      await fetch(url, {
        method: 'POST',
        headers: { ...headers, origin: 'https://untrusted.example' },
        body,
      })
    ).status,
  ).toBe(403);
  expect((await fetch(url, { headers })).status).toBe(405);
  expect(
    (await fetch(url, { method: 'POST', headers: { 'x-rigshelf-token': data.token }, body }))
      .status,
  ).toBe(415);
  expect(
    (await fetch(url, { method: 'POST', headers, body: JSON.stringify({ command: 'untrusted' }) }))
      .status,
  ).toBe(400);
  expect(calls).toHaveLength(0);
  const before = data.store.settings();
  const response = await fetch(url, { method: 'POST', headers, body });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ path: data.project });
  expect(calls).toEqual([data.project]);
  expect(data.store.projects()).toHaveLength(0);
  expect(data.store.settings()).toEqual(before);
  expect(data.store.list('approval')).toHaveLength(0);
});

test('the workbench opens at rigshelf.localhost and still refuses other hosts and origins', async () => {
  const data = await serverFixture();
  const access = new URL(data.server.accessUrl);
  expect(access.hostname).toBe('rigshelf.localhost');
  const headers = { 'x-rigshelf-token': data.token };
  const request = (host: string, origin?: string) =>
    fetch(`${data.base}/api/state`, {
      headers: { ...headers, host: `${host}:${access.port}`, ...(origin ? { origin } : {}) },
    });
  expect((await request('rigshelf.localhost', access.origin)).status).toBe(200);
  expect((await request('127.0.0.1')).status).toBe(200);
  expect((await request('other.localhost')).status).toBe(403);
  expect(
    (await request('rigshelf.localhost', `http://other.localhost:${access.port}`)).status,
  ).toBe(403);
});

test('a tunnelled workbench accepts its public port and prints the URL for it', async () => {
  const value = await fixture();
  cleanup.push(() => value.cleanup());
  const remotePort = freePort();
  const publicPort = freePort();
  const server = startServer(value.store, remotePort, { publicPort });
  cleanup.unshift(async () => {
    await server.stop(true);
  });
  type Link = { upstream?: Bun.Socket; pending: Uint8Array[] };
  const forwarder = Bun.listen<Link>({
    hostname: '127.0.0.1',
    port: publicPort,
    socket: {
      open(client) {
        client.data = { pending: [] };
        void Bun.connect({
          hostname: '127.0.0.1',
          port: remotePort,
          socket: {
            data(_, chunk) {
              client.write(chunk);
            },
            close() {
              client.end();
            },
          },
        }).then((upstream) => {
          client.data.upstream = upstream;
          for (const chunk of client.data.pending.splice(0)) upstream.write(chunk);
        });
      },
      data(client, chunk) {
        if (client.data.upstream) client.data.upstream.write(chunk);
        else client.data.pending.push(chunk);
      },
      close(client) {
        client.data.upstream?.end();
      },
    },
  });
  cleanup.unshift(async () => forwarder.stop(true));
  const access = new URL(server.accessUrl);
  expect(access.host).toBe(`rigshelf.localhost:${publicPort}`);
  const token = new URLSearchParams(access.hash.slice(1)).get('access')!;
  const state = await fetch(`http://127.0.0.1:${publicPort}/api/state`, {
    headers: { host: access.host, origin: access.origin, 'x-rigshelf-token': token },
  });
  expect(state.status).toBe(200);
  const foreign = await fetch(`http://127.0.0.1:${publicPort}/api/state`, {
    headers: { host: `rigshelf.localhost:${publicPort + 1}`, 'x-rigshelf-token': token },
  });
  expect(foreign.status).toBe(403);
});

test('an attached remote workbench names its machine in the state it serves', async () => {
  const value = await fixture();
  cleanup.push(() => value.cleanup());
  const port = freePort();
  const server = startServer(value.store, port, { remoteName: 'build-box' });
  cleanup.unshift(async () => {
    await server.stop(true);
  });
  const token = new URLSearchParams(new URL(server.accessUrl).hash.slice(1)).get('access')!;
  const state = await (
    await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { 'x-rigshelf-token': token } })
  ).json();
  expect(state.machine).toEqual({ remote: 'build-box' });
  const local = await serverFixture();
  const plain = await (
    await fetch(`${local.base}/api/state`, { headers: { 'x-rigshelf-token': local.token } })
  ).json();
  expect(plain.machine).toBeUndefined();
});

test('routes from the shared API validate input, keep the error shape and stay behind the access token', async () => {
  const data = await serverFixture();
  const headers = { 'x-rigshelf-token': data.token, 'content-type': 'application/json' };
  expect((await fetch(`${data.base}/api/v2/health`)).status).toBe(403);
  const health = await fetch(`${data.base}/api/v2/health`, { headers });
  expect(health.status).toBe(200);
  expect(health.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect(Array.isArray(await health.json())).toBe(true);
  const post = (path: string, body: unknown) =>
    fetch(`${data.base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const missing = await post('/api/v2/mcp/target', { id: 'missing' });
  expect(missing.status).toBe(400);
  expect(((await missing.json()) as { error: string }).error).toContain('MCP server');
  expect((await post('/api/v2/mcp/target', { wrong: 1 })).status).toBe(400);
  const created = (await (
    await post('/api/v2/mcp', {
      name: 'local-tools',
      mcp: { transport: 'stdio', command: 'node', args: ['server.js'], env: {}, headers: {} },
    })
  ).json()) as { id: string };
  expect(((await (await post('/api/v2/inbox/seen', {})).json()) as { ok: boolean }).ok).toBe(true);
  const bare = await fetch(`${data.base}/api/v2/inbox/seen`, {
    method: 'POST',
    headers: { 'x-rigshelf-token': data.token },
  });
  expect(bare.status).toBe(415);
  const put = (body: unknown) =>
    fetch(`${data.base}/api/v2/settings`, { method: 'PUT', headers, body: JSON.stringify(body) });
  const current = data.store.settings();
  const invalid = await put({
    ...current,
    aiConfigRoots: [{ path: 'relative', provider: 'claude' }],
  });
  expect(invalid.status).toBe(400);
  expect(((await invalid.json()) as { error: string }).error).toContain('absolute');
  const saved = await put({ ...current, discoveryDays: 7 });
  expect(saved.status).toBe(200);
  expect(data.store.settings().discoveryDays).toBe(7);
  const stale = await post('/api/v2/mcp/test', { id: created.id, digest: 'outdated' });
  expect(stale.status).toBe(409);
  expect(((await stale.json()) as { error: string }).error).toContain('changed');
  const source = (await (
    await post('/api/v2/sources', { input: 'example/http-fixture', research: false })
  ).json()) as { id: string };
  const index = await fetch(`${data.base}/api/v2/sources/${source.id}/index`, { headers });
  expect(index.status).toBe(200);
  expect(await index.json()).toBeNull();
  const traversal = await fetch(`${data.base}/api/v2/sources/bad%2F..%2Fpresets%2Fbase`, {
    method: 'DELETE',
    headers,
  });
  expect(traversal.status).toBeGreaterThanOrEqual(400);
  expect(data.store.get('preset', 'base')).toBeDefined();
  const removed = await fetch(`${data.base}/api/v2/sources/${source.id}`, {
    method: 'DELETE',
    headers,
  });
  expect(await removed.json()).toEqual({ removed: true });
});

test('a Skill imported from a source over HTTP comes back as JSON even with unset optional fields', async () => {
  const data = await serverFixture();
  const headers = { 'x-rigshelf-token': data.token, 'content-type': 'application/json' };
  const actualFetch = globalThis.fetch;
  const source = (await (
    await actualFetch(`${data.base}/api/v2/sources`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ input: 'example/import-fixture', research: false }),
    })
  ).json()) as Source;
  spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/commits/HEAD')) return Response.json({ sha: 'b'.repeat(40) });
        if (url.pathname.includes('/git/trees/'))
          return Response.json({
            truncated: false,
            tree: [{ path: 'skills/probe/SKILL.md', type: 'blob', mode: '100644', size: 60 }],
          });
        if (url.hostname === 'raw.githubusercontent.com')
          return new Response('---\nname: probe\ndescription: An isolated fixture.\n---\nBody\n');
        if (url.hostname === 'api.github.com') return Response.json({ archived: false });
        throw new Error('Unexpected fixture network request.');
      },
      { preconnect: actualFetch.preconnect },
    ),
  );
  try {
    const response = await actualFetch(`${data.base}/api/v2/sources/${source.id}/import`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: 'skills/probe/SKILL.md' }),
    });
    expect(response.status).toBe(200);
    const entry = (await response.json()) as { id: string; name: string };
    expect(entry.name).toBe('probe');
    expect(data.store.entry(entry.id)).toBeDefined();
  } finally {
    mock.restore();
  }
});

test('forced shutdown waits for a link import that is writing to the library after its client disconnects', async () => {
  const data = await serverFixture();
  const actualFetch = globalThis.fetch;
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const began = new Promise<void>((resolve) => {
    entered = resolve;
  });
  spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/commits/HEAD')) return Response.json({ sha: 'd'.repeat(40) });
        if (url.pathname.includes('/git/trees/'))
          return Response.json({
            truncated: false,
            tree: [{ path: 'skills/probe/SKILL.md', type: 'blob', mode: '100644', size: 60 }],
          });
        if (url.hostname === 'raw.githubusercontent.com') {
          entered();
          await gate;
          return new Response('---\nname: probe\ndescription: An isolated fixture.\n---\nBody\n');
        }
        if (url.hostname === 'api.github.com') return Response.json({ archived: false });
        throw new Error('Unexpected fixture network request.');
      },
      { preconnect: actualFetch.preconnect },
    ),
  );
  let closing: Promise<void> | undefined;
  try {
    const pending = actualFetch(`${data.base}/api/v2/link/add`, {
      method: 'POST',
      headers: { 'x-rigshelf-token': data.token, 'content-type': 'application/json' },
      body: JSON.stringify({
        candidates: [
          {
            type: 'repo',
            id: 'example/link-fixture',
            repo: 'example/link-fixture',
            skills: ['probe'],
            label: 'example/link-fixture',
            reason: 'fixture',
            known: false,
          },
        ],
      }),
    }).catch(() => undefined);
    await began;
    let closed = false;
    closing = data.server.stop(true).then(() => {
      closed = true;
    });
    await pending;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(closed).toBe(false);
    release();
    await closing;
    expect(data.store.entries().some((entry) => entry.name === 'probe')).toBe(true);
  } finally {
    release();
    try {
      await closing;
      await data.server.stop(true);
    } finally {
      mock.restore();
    }
  }
});

test('entry routes read a snapshot and its files, archive it and refuse malformed indexes', async () => {
  const { base, token, store } = await serverFixture();
  const headers = { 'x-rigshelf-token': token, 'content-type': 'application/json' };
  const created = (await (
    await fetch(`${base}/api/v2/custom`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'http-guide', description: 'A fixture.', body: 'Steps.' }),
    })
  ).json()) as { id: string };
  const detail = (await (
    await fetch(`${base}/api/v2/entries/${created.id}`, { headers })
  ).json()) as { entry: { name: string }; files: { path: string }[] };
  expect(detail.entry.name).toBe('http-guide');
  const index = detail.files.findIndex((file) => file.path === 'SKILL.md');
  const file = (await (
    await fetch(`${base}/api/v2/entries/${created.id}/files/${index}`, { headers })
  ).json()) as { path: string; text: string };
  expect(file.path).toBe('SKILL.md');
  expect(file.text).toContain('Steps.');
  expect((await fetch(`${base}/api/v2/entries/${created.id}/files/x`, { headers })).status).toBe(
    400,
  );
  const archived = await fetch(`${base}/api/v2/entries/${created.id}`, {
    method: 'DELETE',
    headers: { 'x-rigshelf-token': token },
  });
  expect(await archived.json()).toEqual({ archived: true });
  expect(store.entry(created.id)?.archived).toBe(true);
});

test('setup routes refuse unknown IDs and grant project automation only after applying a kit', async () => {
  const { base, token, store, project, home } = await serverFixture();
  const headers = { 'x-rigshelf-token': token, 'content-type': 'application/json' };
  const send = (method: string, path: string, body?: unknown) =>
    fetch(`${base}/api/v2${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  expect((await send('GET', '/plans/missing-plan')).status).toBe(400);
  expect((await send('POST', '/plans/missing-plan/apply', {})).status).toBe(400);
  expect((await send('PUT', '/automation/missing-project', { enabled: true })).status).toBe(400);
  expect((await send('POST', '/trust/missing-entry', {})).status).toBe(400);
  expect((await send('POST', '/projects/missing-project/check', { auto: true })).status).toBe(400);
  expect(store.list('approval')).toEqual([]);
  expect(store.list('trust')).toEqual([]);
  await Bun.write(`${project}/package.json`, '{}');
  await scan(store, { roots: [project], globals: false, home });
  const known = store.projects()[0]!;
  const automation = `/automation/${known.id}`;
  const prepared = await send('POST', '/plans', {
    projectPath: project,
    providers: ['codex'],
    entryIds: [],
  });
  expect(prepared.status).toBe(200);
  const plan = (await prepared.json()) as { id: string };
  expect((await send('PUT', automation, { enabled: true })).status).toBe(400);
  expect(store.list('approval')).toEqual([]);
  expect((await send('POST', `/plans/${plan.id}/apply`)).status).toBe(200);
  const enabled = await send('PUT', automation, { enabled: true });
  expect(enabled.status).toBe(200);
  expect(await enabled.json()).toEqual({ enabled: true });
  expect(store.list('approval')).toMatchObject([{ enabled: true }]);
  expect(store.list('trust')).toEqual([]);
  const disabled = await send('PUT', automation, { enabled: false });
  expect(disabled.status).toBe(200);
  expect(await disabled.json()).toEqual({ enabled: false });
  expect(store.list('approval').some((value) => (value as { enabled: boolean }).enabled)).toBe(
    false,
  );
});

test('package checks use only the reviewed npm name for an MCP or an npm Plugin', async () => {
  const { base, token, store } = await serverFixture();
  const entry = createMcpEntry(store, {
    name: 'package-guide',
    mcp: {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@example/tool@1.2.3', '--local', 'fixture'],
    },
  });
  const plugin = savePluginReference(store, {
    format: 'rigshelf-native-plugin-reference',
    provider: 'opencode',
    nativeId: '@example/tool@2.0.0',
    manifest: 'npm',
    components: [],
  });
  const custom = createMcpEntry(store, {
    name: 'local-tool',
    mcp: { transport: 'stdio', command: 'bun', args: ['./local.ts'] },
  });
  const headers = { 'x-rigshelf-token': token, 'content-type': 'application/json' };
  const realFetch = globalThis.fetch;
  let checks = 0;
  const mockFetch = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(input) !== 'https://registry.npmjs.org/%40example%2Ftool/latest')
          throw new Error('Unexpected registry URL');
        expect(init?.credentials).toBe('omit');
        checks++;
        return Response.json({ name: '@example/tool', version: '2.0.0' });
      },
      { preconnect: realFetch.preconnect },
    ),
  );
  try {
    const check = (id: string, name: string) =>
      realFetch(`${base}/api/v2/entries/${id}/npm-version`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name }),
      });
    expect((await check(entry.id, 'different-package')).status).toBe(400);
    expect((await check(custom.id, '@example/tool')).status).toBe(400);
    expect(checks).toBe(0);
    for (const snapshot of [entry, plugin]) {
      const response = await check(snapshot.id, '@example/tool');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ latest: '2.0.0' });
    }
    expect(checks).toBe(2);
  } finally {
    mockFetch.mockRestore();
  }
});

test('Inbox counts a shared Agent once as its first, additional and last copies arrive or leave', async () => {
  const { base, token, store, project, home } = await serverFixture();
  const headers = { 'x-rigshelf-token': token, 'content-type': 'application/json' };
  const seen = async () =>
    expect(
      (await fetch(`${base}/api/v2/inbox/seen`, { method: 'POST', headers, body: '{}' })).status,
    ).toBe(200);
  const inbox = async () => {
    const response = await fetch(`${base}/api/v2/inbox`, { headers });
    expect(response.status).toBe(200);
    return (await response.json()) as import('../src/api/schemas').ChangeSet;
  };
  await Bun.write(`${project}/package.json`, '{}');
  const rescan = () => scan(store, { roots: [project], globals: false, home });
  await rescan();
  await seen();
  const path = (provider: string) => `${project}/.${provider}/agents/fixture-check.md`;
  for (const provider of ['claude', 'gemini']) await Bun.write(path(provider), 'Same content.');
  await rescan();
  const added = await inbox();
  expect(added.added.filter((item) => item.name === 'fixture-check')).toMatchObject([
    { installCount: 2, kind: 'agent' },
  ]);
  await seen();
  await Bun.write(path('opencode'), 'A variant.');
  await rescan();
  const more = await inbox();
  expect(more.added).toHaveLength(0);
  expect(more.changed.filter((item) => item.name === 'fixture-check')).toMatchObject([
    { installCount: 3 },
  ]);
  await seen();
  await Bun.file(path('gemini')).delete();
  await rescan();
  const fewer = await inbox();
  expect(fewer.removed).toHaveLength(0);
  expect(fewer.changed.filter((item) => item.name === 'fixture-check')).toMatchObject([
    { installCount: 2 },
  ]);
  await seen();
  for (const provider of ['claude', 'opencode']) await Bun.file(path(provider)).delete();
  await rescan();
  expect((await inbox()).removed.filter((item) => item.name === 'fixture-check')).toHaveLength(1);
});

test('Inbox reports a second saved revision of an uninstalled Skill as one changed item', async () => {
  const { base, token, store } = await serverFixture();
  const original = sampleSkill(store, 'fixture-revisions');
  const headers = { 'x-rigshelf-token': token, 'content-type': 'application/json' };
  expect(
    (await fetch(`${base}/api/v2/inbox/seen`, { method: 'POST', headers, body: '{}' })).status,
  ).toBe(200);
  createCustomSkill(store, {
    name: original.name,
    description: original.description,
    body: 'Use the second workflow.',
    tags: [],
  });
  const response = await fetch(`${base}/api/v2/inbox`, { headers });
  expect(response.status).toBe(200);
  const inbox = (await response.json()) as import('../src/api/schemas').ChangeSet;
  expect(inbox.counts).toEqual({ added: 0, changed: 1, removed: 0 });
  expect(inbox.changed).toMatchObject([{ name: original.name, versionCount: 2, installCount: 0 }]);
});

test('the release route reports a newer release from the daily check', async () => {
  const data = await serverFixture();
  const headers = { 'x-rigshelf-token': data.token };
  const saved = { CI: process.env.CI, off: process.env.RIGSHELF_NO_UPDATE_CHECK };
  delete process.env.CI;
  delete process.env.RIGSHELF_NO_UPDATE_CHECK;
  const cache = (latest: string) =>
    Bun.write(
      `${data.store.directory}/version-check.json`,
      JSON.stringify({ checkedAt: Date.now(), latest }),
    );
  try {
    await cache('0.0.1');
    const current = await (await fetch(`${data.base}/api/v2/release`, { headers })).json();
    expect(current.latest).toBeUndefined();
    await cache('99.0.0');
    const release = await (await fetch(`${data.base}/api/v2/release`, { headers })).json();
    expect(release).toMatchObject({ latest: '99.0.0' });
    expect(typeof release.command).toBe('string');
    process.env.RIGSHELF_NO_UPDATE_CHECK = '1';
    const quiet = await (await fetch(`${data.base}/api/v2/release`, { headers })).json();
    expect(quiet.latest).toBeUndefined();
  } finally {
    if (saved.CI !== undefined) process.env.CI = saved.CI;
    if (saved.off !== undefined) process.env.RIGSHELF_NO_UPDATE_CHECK = saved.off;
    else delete process.env.RIGSHELF_NO_UPDATE_CHECK;
  }
});

test('the integrations routes list agents and refuse one Rigshelf cannot connect', async () => {
  const data = await serverFixture();
  const headers = { 'x-rigshelf-token': data.token, 'content-type': 'application/json' };
  const path = process.env.PATH;
  process.env.PATH = '';
  try {
    const listed = await (await fetch(`${data.base}/api/v2/integrations`, { headers })).json();
    expect(listed.map((item: { state: string }) => item.state)).toEqual([
      'no-cli',
      'no-cli',
      'no-cli',
      'no-cli',
    ]);
    const refused = await fetch(`${data.base}/api/v2/integrations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agent: 'codex' }),
    });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toContain('not installed');
  } finally {
    process.env.PATH = path;
  }
});
