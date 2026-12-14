import { afterEach, expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { exportLibrary } from '../src/core/backup';
import { Store } from '../src/core/store';
import { browserLauncher, openWorkbenchServer } from '../src/platform/workbench-start';
import { startServer } from '../src/server';
import { fixture, freePort } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test('desktop launchers are skipped for remote terminals, headless Linux and automation', () => {
  expect(browserLauncher('darwin', {})).toBe('/usr/bin/open');
  expect(browserLauncher('win32', {})).toBe('explorer.exe');
  expect(browserLauncher('linux', { WAYLAND_DISPLAY: 'wayland-0' })).toBe('xdg-open');
  expect(browserLauncher('linux', {})).toBeUndefined();
  for (const env of [
    { CI: '1' },
    { SSH_TTY: 'tty' },
    { SSH_CONNECTION: 'remote' },
    { BROWSER: 'none' },
  ])
    expect(browserLauncher('darwin', env)).toBeUndefined();
});

test('the browser gets one short-lived redirect and the launcher never sees the catalog key', async () => {
  const data = await fixture();
  const server = startServer(data.store, freePort(), { backgroundChecks: false });
  cleanups.push(async () => {
    await server.stop(true);
    await data.cleanup();
  });
  const launch = () => new URL(server.browserLaunchUrl());
  const fetchLaunch = (url: URL, options: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${url.port}${url.pathname}`, { ...options, redirect: 'manual' });
  const stale = launch();
  const current = launch();
  expect(current.hash).toBe('');
  expect(current.href.includes(new URL(server.accessUrl).hash.slice(8))).toBe(false);
  expect((await fetchLaunch(stale)).status).toBe(404);
  expect(
    (await fetchLaunch(current, { headers: { Origin: 'https://example.invalid' } })).status,
  ).toBe(403);
  expect((await fetchLaunch(current, { method: 'POST' })).status).toBe(404);
  const redirect = await fetchLaunch(current);
  expect(redirect.status).toBe(302);
  expect(redirect.headers.get('location') === server.accessUrl).toBe(true);
  expect(redirect.headers.get('cache-control')).toBe('no-store');
  expect((await fetchLaunch(current)).status).toBe(404);
});

test('an option for another command cannot accidentally start the workbench', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const child = Bun.spawn([process.execPath, resolve('src/cli.ts'), '--yes'], {
    env: { HOME: data.home, RIGSHELF_DATA_DIR: data.store.directory },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const timeout = setTimeout(() => child.kill('SIGKILL'), 4000);
  try {
    expect(await child.exited).toBe(1);
    expect(await new Response(child.stderr).text()).toContain('--help');
    expect((await new Response(child.stdout).text()).length).toBe(0);
  } finally {
    clearTimeout(timeout);
  }
});

test('the real CLI prints a usable private URL and gracefully drains its isolated inventory on SIGTERM', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  await Bun.write(join(data.project, 'package.json'), '{}');
  for (let index = 0; index < 3; index++)
    await Bun.write(
      join(data.project, '.agents/skills', `cli-fixture-${index}`, 'SKILL.md'),
      `---\nname: cli-fixture-${index}\ndescription: Use for isolated CLI verification.\n---\n\nKeep inputs explicit.\n`,
    );
  data.store.put('settings', {
    id: 'main',
    ...data.store.settings(),
    roots: [data.project],
    scanGlobals: false,
  });
  const reservation = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('fixture'),
  });
  const port = reservation.port!;
  await reservation.stop(true);
  const child = Bun.spawn([process.execPath, resolve('src/cli.ts'), 'ui', '--port', String(port)], {
    env: { RIGSHELF_DATA_DIR: data.store.directory },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stderr = new Response(child.stderr).text();
  cleanups.unshift(async () => {
    if (child.exitCode === null) child.kill('SIGKILL');
    await child.exited;
  });
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let printed = '';
  let access: string | undefined;
  while (!access) {
    const part = await reader.read();
    if (part.done) throw new Error('Fixture CLI ended before printing its private URL.');
    printed += decoder.decode(part.value, { stream: true });
    if (printed.length > 64 * 1024)
      throw new Error('Fixture CLI startup output exceeded its bound.');
    access = printed.match(/http:\/\/rigshelf\.localhost:\d+\/#access=[a-f0-9]{64}/)?.[0];
  }
  const remaining = (async () => {
    let part = await reader.read();
    while (!part.done) part = await reader.read();
    reader.releaseLock();
  })();
  expect(printed).toContain('Rigshelf is ready at');
  const base = `http://127.0.0.1:${new URL(access).port}`;
  const token = new URLSearchParams(new URL(access).hash.slice(1)).get('access')!;
  expect((await fetch(`${base}/api/state`)).status).toBe(403);
  const started = await fetch(`${base}/api/v2/scan`, {
    method: 'POST',
    headers: { 'x-rigshelf-token': token, 'content-type': 'application/json' },
    body: '{}',
  });
  expect(started.status).toBe(200);
  child.kill('SIGTERM');
  expect(await child.exited).toBe(0);
  expect(await stderr).toContain('Closing Rigshelf.');
  await remaining;
  expect(data.store.entries()).toHaveLength(3);
  expect(data.store.events().some((event) => event.action === 'scan.completed')).toBe(true);
  expect(data.store.planSummaries()).toEqual([]);
}, 10000);

test('same-catalog access survives a process restart, stays out of state/portable exports and can be explicitly rotated', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const blocker = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('fixture'),
  });
  const port = blocker.port;
  await blocker.stop(true);
  const first = startServer(data.store, port);
  const token = new URL(first.accessUrl).hash.slice(8);
  await first.stop(true);
  data.store.close();
  const reopened = new Store(data.store.directory);
  cleanups.unshift(async () => reopened.close());
  const second = startServer(reopened, port);
  expect(second.accessUrl).toContain(token);
  const headers = { 'x-rigshelf-token': token };
  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`, { headers })).text();
  expect(state).not.toContain(token);
  expect(JSON.stringify(exportLibrary(reopened))).not.toContain(token);
  await second.stop(true);
  const reset = startServer(reopened, port, { resetAccess: true });
  cleanups.unshift(async () => {
    await reset.stop(true);
  });
  expect(reset.accessUrl).not.toContain(token);
  expect((await fetch(`http://127.0.0.1:${port}/api/state`, { headers })).status).toBe(403);
  const next = new URL(reset.accessUrl).hash.slice(8);
  expect(
    (await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { 'x-rigshelf-token': next } }))
      .status,
  ).toBe(200);
});

test('an occupied explicit port starts no automation and changes no access record; implicit default collisions advance without stopping a listener', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const explicit = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('owned fixture listener'),
  });
  cleanups.unshift(async () => {
    await explicit.stop(true);
  });
  expect(() => openWorkbenchServer(data.store, explicit.port, true)).toThrow('is in use');
  expect(data.store.get('local-ui-access', 'main')).toBeUndefined();
  expect(await (await fetch(`http://127.0.0.1:${explicit.port}`)).text()).toBe(
    'owned fixture listener',
  );
  let defaultBlocker: Bun.Server<undefined> | undefined;
  try {
    defaultBlocker = Bun.serve({
      hostname: '127.0.0.1',
      port: 47471,
      fetch: () => new Response('default fixture'),
    });
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'EADDRINUSE') throw error;
  }
  if (defaultBlocker)
    cleanups.unshift(async () => {
      await defaultBlocker.stop(true);
    });
  const { server, moved } = openWorkbenchServer(data.store);
  cleanups.unshift(async () => {
    await server.stop(true);
  });
  expect(moved).toBe(true);
  expect(server.port).toBeGreaterThan(47471);
  expect(server.port).toBeLessThanOrEqual(47478);
  if (defaultBlocker)
    expect(await (await fetch('http://127.0.0.1:47471')).text()).toBe('default fixture');
});
