import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeAiDrafts } from './core/ai-assistance';
import { compareArchive, exportArchive, importArchive } from './core/archive';
import { Automation } from './core/automation';
import { closeBackupJobs } from './core/backup-jobs';
import type { BackupTransportFactory } from './core/backup-transport';
import { readBounded } from './core/bounded-read';
import type { RemoteRunner } from './core/machine-ssh';
import { inside } from './core/safety';
import { inventoryScan } from './core/scan-lifecycle';
import type { Store } from './core/store';
import {
  assetMetadata,
  catalogState,
  catalogStateTag,
  projectSummary,
  state,
} from './core/workbench-state';
import type { AiDriver } from './platform/ai-runner';
import { devBuild } from './platform/dev-build';
import { createDirectoryPicker, type DirectoryPickerDriver } from './platform/folder-picker';
import { createServices } from './services/http';

const MAX_JSON_REQUEST_BYTES = 32 * 1024 * 1024;

const LAUNCH_WINDOW_MS = 30_000;
export type WorkbenchServer = Bun.Server<undefined> & {
  accessUrl: string;
  browserLaunchUrl: () => string;
};
async function readJson(request: Request): Promise<unknown> {
  if (!request.body) throw new Error('JSON body is required.');
  const body = await readBounded(
    request.body,
    MAX_JSON_REQUEST_BYTES,
    () => new Error('JSON request exceeds 32 MiB. Use a compressed archive for library imports.'),
  );
  return JSON.parse(body.toString('utf8'));
}
export function startServer(
  store: Store,
  port = 47471,
  options: {
    chooseDirectory?: DirectoryPickerDriver;
    aiDriver?: AiDriver;
    resetAccess?: boolean;
    backupTransport?: BackupTransportFactory;
    publicPort?: number;
    remoteName?: string;
    machineRunner?: RemoteRunner;
    machineHome?: string;
    backgroundChecks?: boolean;
  } = {},
): WorkbenchServer {
  let token = '';
  let launch: { path: string; expires: number } | undefined;
  const root = resolve(
    fileURLToPath(new URL(Bun.isStandaloneExecutable ? './dist' : '../dist', import.meta.url)),
  );
  const publicPort = options.publicPort ?? port;
  const hosts = [
    `rigshelf.localhost:${publicPort}`,
    ...new Set([port, publicPort].flatMap((value) => [`127.0.0.1:${value}`, `localhost:${value}`])),
    `rigshelf.localhost:${port}`,
  ];
  const origins = hosts.map((host) => `http://${host}`);
  const base = origins[0];
  const directoryPicker = createDirectoryPicker(options.chooseDirectory);
  const services = createServices(store, {
    backgroundChecks: options.backgroundChecks,
    aiDriver: options.aiDriver,
    backupTransport: options.backupTransport,
    machineAccess:
      options.machineRunner || options.machineHome
        ? { run: options.machineRunner, home: options.machineHome ?? homedir() }
        : undefined,
  });
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  };
  const activeRequests = new Set<Promise<Response>>();
  let closing = false;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    maxRequestBodySize: 128 * 1024 * 1024,
    idleTimeout: 60,
    fetch(request) {
      if (closing)
        return Response.json(
          { error: 'The workbench is shutting down. Reopen it before continuing.' },
          { status: 503, headers },
        );
      const pending = handleRequest(request);
      activeRequests.add(pending);
      return pending.finally(() => activeRequests.delete(pending));
    },
    error() {
      return Response.json(
        { error: 'The workbench could not complete this request. Reopen it and try again.' },
        { status: 500, headers },
      );
    },
  });
  async function handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const host = request.headers.get('host');
    if (!host || !hosts.includes(host))
      return new Response('Invalid host', { status: 403, headers });
    const origin = request.headers.get('origin');
    if (origin && !origins.includes(origin))
      return new Response('Origin denied', { status: 403, headers });
    // Never pass the persistent access key to a desktop launcher's command line.
    if (url.pathname.startsWith('/launch/')) {
      if (
        request.method !== 'GET' ||
        !launch ||
        url.pathname !== launch.path ||
        Date.now() >= launch.expires
      )
        return new Response('Invalid or expired launch link.', { status: 404, headers });
      launch = undefined;
      return new Response(null, {
        status: 302,
        headers: { ...headers, Location: `${base}/#access=${token}` },
      });
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.headers.get('x-rigshelf-token') !== token)
        return Response.json(
          {
            error:
              'Open the private access URL printed by rigshelf. The access key is required for this workbench.',
          },
          { status: 403, headers },
        );
      if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method))
        return new Response('Method denied', { status: 405, headers });
      if (url.pathname === '/api/pick-directory' && request.method !== 'POST')
        return new Response('Method denied', { status: 405, headers });
      if (url.pathname === '/api/library-export' && request.method === 'GET') {
        try {
          const expected = url.searchParams.get('expected') || undefined;
          if (expected && !/^[a-f0-9]{64}$/.test(expected))
            throw new Error('Invalid backup review fingerprint.');
          const archive = exportArchive(store, expected);
          return new Response(new Uint8Array(archive.bytes).buffer, {
            headers: {
              ...headers,
              'Content-Type': 'application/gzip',
              'Content-Disposition': 'attachment; filename="rigshelf-library.json.gz"',
              'X-Rigshelf-Excluded': String(archive.excluded),
            },
          });
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : 'Export failed' },
            { status: 400, headers },
          );
        }
      }
      if (
        url.pathname === '/api/backup-review' &&
        request.method === 'POST' &&
        request.headers.get('content-type') === 'application/gzip'
      ) {
        try {
          return Response.json(compareArchive(store, new Uint8Array(await request.arrayBuffer())), {
            headers,
          });
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : 'Backup comparison failed' },
            { status: 400, headers },
          );
        }
      }
      if (url.pathname === '/api/library-import' && request.method === 'POST') {
        if (request.headers.get('content-type') !== 'application/gzip')
          return new Response('Gzip required', { status: 415, headers });
        try {
          return Response.json(
            importArchive(
              store,
              new Uint8Array(await request.arrayBuffer()),
              url.searchParams.get('apply') === '1',
            ),
            { headers },
          );
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : 'Import failed' },
            { status: 400, headers },
          );
        }
      }
      const hasBody =
        ['POST', 'PUT', 'PATCH'].includes(request.method) ||
        (request.method === 'DELETE' && request.body !== null);
      if (hasBody && !request.headers.get('content-type')?.startsWith('application/json'))
        return new Response('JSON required', { status: 415, headers });
      if (url.pathname === '/api/v2/ai/chat' && request.method === 'POST') {
        server.timeout(request, 0);
        return new Response(
          services.chat(await readJson(request).catch(() => ({})), request.signal),
          {
            headers: {
              ...headers,
              'Content-Type': 'application/x-ndjson',
              'Cache-Control': 'no-store',
            },
          },
        );
      }
      if (url.pathname.startsWith('/api/v2/')) {
        if (!services.api.handles(request.method, url.pathname))
          return Response.json({ error: 'Unknown route.' }, { status: 404, headers });
        if (
          /^\/api\/v2\/(?:ai|updates|link|install|mcp)\/|^\/api\/v2\/(?:project-scan|integrations)$/.test(
            url.pathname,
          )
        )
          server.timeout(request, 0);
        const response = await services.api.fetch(request);
        if (response.ok && url.pathname.startsWith('/api/v2/automation/')) await automation.sync();
        const merged = new Headers(response.headers);
        for (const [name, value] of Object.entries(headers)) merged.set(name, value);
        return new Response(response.body, { status: response.status, headers: merged });
      }
      if (
        ['/api/state/catalog', '/api/state/assets'].includes(url.pathname) &&
        request.method === 'GET'
      ) {
        const includeGlobal = url.pathname === '/api/state/catalog';
        const tag = catalogStateTag(store, includeGlobal);
        if (request.headers.get('if-none-match') === tag)
          return new Response(null, { status: 304, headers: { ...headers, ETag: tag } });
        const body = JSON.stringify(includeGlobal ? catalogState(store) : assetMetadata(store));
        const gzip = /\bgzip\b/.test(request.headers.get('accept-encoding') ?? '');
        return new Response(gzip ? Bun.gzipSync(body, { level: 1 }) : body, {
          headers: {
            ...headers,
            ETag: tag,
            'content-type': 'application/json',
            vary: 'accept-encoding',
            ...(gzip ? { 'content-encoding': 'gzip' } : {}),
          },
        });
      }
      if (
        ['/api/state', '/api/state/workspace'].includes(url.pathname) &&
        request.method === 'GET'
      ) {
        const data = state(store);
        return Response.json(
          {
            ...data,
            projects: url.pathname.endsWith('/workspace')
              ? data.projects.map(projectSummary)
              : data.projects,
            ...(options.remoteName ? { machine: { remote: options.remoteName } } : {}),
          },
          { headers },
        );
      }
      try {
        if (url.pathname === '/api/dev-build' && request.method === 'GET')
          return Response.json(await devBuild(root), { headers });
        if (url.pathname === '/api/pick-directory') {
          server.timeout(request, 0);
          const input: unknown = await readJson(request);
          return Response.json(await directoryPicker.pick(input, request.signal), { headers });
        }
        return Response.json({ error: 'Unknown route.' }, { status: 404, headers });
      } catch (error) {
        return Response.json(
          { error: error instanceof Error ? error.message : 'Operation failed' },
          { status: 400, headers },
        );
      }
    }
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response('Method denied', { status: 405, headers });
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {
      return new Response('Invalid path encoding', { status: 400, headers });
    }
    const path = resolve(root, `.${decodedPath}`);
    if (!inside(root, path)) return new Response('Not found', { status: 404, headers });
    if (path !== root && (await Bun.file(path).exists()))
      return new Response(Bun.file(path), { headers });
    if (decodedPath.startsWith('/assets/'))
      return new Response('Interface asset not found. Reload the workbench.', {
        status: 404,
        headers,
      });
    const index = Bun.file(join(root, 'index.html'));
    if (!(await index.exists()))
      return new Response('Build the web UI with bun run build, then restart.', {
        status: 503,
        headers,
      });
    const html = await index.text();
    return new Response(html, {
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  try {
    token = store.transaction(() => {
      const saved = store.get<{ id: string; token: string }>('local-ui-access', 'main');
      if (!options.resetAccess && saved && /^[a-f0-9]{64}$/.test(saved.token)) return saved.token;
      const next = randomBytes(32).toString('hex');
      store.put('local-ui-access', { id: 'main', token: next });
      return next;
    });
  } catch (error) {
    void server.stop(true);
    throw error;
  }
  const automation = new Automation(store);
  const stop = server.stop.bind(server);
  void automation
    .sync()
    .catch((error) =>
      store.event('automation.failed', error instanceof Error ? error.message : 'Startup failed'),
    );
  server.stop = async (closeActiveConnections?: boolean) => {
    closing = true;
    const stopped = stop(closeActiveConnections);
    const settled = await Promise.allSettled([
      stopped,
      closeAiDrafts(store),
      closeBackupJobs(store),
      directoryPicker.close(),
      inventoryScan(store).close(),
      automation.stop(),
      services.dispose(),
      ...activeRequests,
    ]);
    const failures = settled
      .filter((result) => result.status === 'rejected')
      .map((result) => result.reason as unknown);
    if (failures.length)
      throw new AggregateError(
        failures,
        'Could not settle all workbench operations during shutdown.',
      );
  };
  return Object.assign(server, {
    accessUrl: `${base}/#access=${token}`,
    browserLaunchUrl() {
      launch = {
        path: `/launch/${randomBytes(32).toString('hex')}`,
        expires: Date.now() + LAUNCH_WINDOW_MS,
      };
      return `${base}${launch.path}`;
    },
  });
}
