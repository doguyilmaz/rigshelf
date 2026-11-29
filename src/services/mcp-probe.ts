import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Mcp } from '../core/model';
import { hash, redact } from '../core/safety';
import { cliEnvironment } from './ai/cli';

/**
 * Starts an MCP server once, asks for its tools and stops it. Only ever run on an explicit request:
 * the definition is third-party code. `${NAME}` references resolve from the environment and are
 * never stored or returned.
 */
export interface McpProbe {
  ok: boolean;
  server?: { name?: string; version?: string };
  tools: { name: string; description?: string }[];
  missing: string[];
  error?: string;
  elapsedMs: number;
}

const PROTOCOL = '2025-06-18';
const TIMEOUT_MS = 20_000;
const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Rigshelf's own credentials are never handed to a third-party server. */
const OWN_CREDENTIALS = /^RIGSHELF_/;

function resolver(environment: Record<string, string | undefined>) {
  const missing = new Set<string>();
  const blocked = new Set<string>();
  const resolve = (value: string) =>
    value.replace(REFERENCE, (_, name: string) => {
      if (OWN_CREDENTIALS.test(name)) {
        blocked.add(name);
        return '';
      }
      const found = environment[name];
      if (found === undefined) missing.add(name);
      return found ?? '';
    });
  return { resolve, missing, blocked };
}

const request = (id: number, method: string, params: unknown = {}) =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params });
const initialize = (id: number) =>
  request(id, 'initialize', {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: 'rigshelf', version: '1.0.0' },
  });
const initialized = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });

interface Reply {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message?: string };
}

function summarize(init: Reply, list: Reply): Omit<McpProbe, 'missing' | 'elapsedMs'> {
  if (init.error || list.error)
    return { ok: false, tools: [], error: (init.error ?? list.error)?.message ?? 'Server error' };
  const info = init.result?.serverInfo as { name?: string; version?: string } | undefined;
  const tools = ((list.result?.tools as { name: string; description?: string }[]) ?? []).map(
    (tool) => ({ name: String(tool.name), description: tool.description?.slice(0, 300) }),
  );
  return { ok: true, server: info && { name: info.name, version: info.version }, tools };
}

async function probeStdio(
  definition: Mcp,
  resolve: (value: string) => string,
  signal: AbortSignal,
): Promise<Omit<McpProbe, 'missing' | 'elapsedMs'>> {
  const folder = await mkdtemp(join(tmpdir(), 'rigshelf-mcp-'));
  const env = Object.fromEntries(
    Object.entries(definition.env).map(([name, value]) => [name, resolve(value)]),
  );
  const child = Bun.spawn([resolve(definition.command!), ...definition.args.map(resolve)], {
    cwd: folder,
    env: { ...cliEnvironment(), ...env },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stop = () => child.kill();
  signal.addEventListener('abort', stop);
  const replies = new Map<number, Reply>();
  const waiting = new Map<number, () => void>();
  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of child.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        try {
          const reply = JSON.parse(line) as Reply;
          if (typeof reply.id === 'number') {
            replies.set(reply.id, reply);
            waiting.get(reply.id)?.();
          }
        } catch {}
      }
    }
  })();
  const ask = (id: number, line: string) =>
    new Promise<Reply>((done, fail) => {
      waiting.set(id, () => done(replies.get(id)!));
      child.exited.then(() => {
        if (!replies.has(id)) fail(new Error('The server exited before answering.'));
      });
      child.stdin.write(`${line}\n`);
    });
  try {
    const init = await ask(1, initialize(1));
    child.stdin.write(`${initialized}\n`);
    const list = await ask(2, request(2, 'tools/list'));
    return summarize(init, list);
  } catch (error) {
    child.kill();
    const stderr = redact(await new Response(child.stderr).text())
      .trim()
      .slice(-400);
    return {
      ok: false,
      tools: [],
      error: signal.aborted
        ? 'The server did not answer within 20 seconds.'
        : stderr || (error as Error).message,
    };
  } finally {
    signal.removeEventListener('abort', stop);
    child.kill();
    await Promise.race([reading, Bun.sleep(500)]);
    await rm(folder, { recursive: true, force: true });
  }
}

async function probeHttp(
  definition: Mcp,
  resolve: (value: string) => string,
  signal: AbortSignal,
): Promise<Omit<McpProbe, 'missing' | 'elapsedMs'>> {
  const url = resolve(definition.url!);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...Object.fromEntries(
      Object.entries(definition.headers).map(([name, value]) => [name, resolve(value)]),
    ),
  };
  const post = async (body: string): Promise<{ reply?: Reply; session?: string }> => {
    const response = await fetch(url, { method: 'POST', headers, body, signal, redirect: 'error' });
    if (response.status === 401 || response.status === 403)
      throw new Error('The server needs sign-in; connect it from your agent first.');
    if (!response.ok && response.status !== 202) throw new Error(`HTTP ${response.status}`);
    const session = response.headers.get('mcp-session-id') ?? undefined;
    const text = await response.text();
    const json = response.headers.get('content-type')?.includes('text/event-stream')
      ? text
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .at(-1)
      : text;
    return { reply: json ? (JSON.parse(json) as Reply) : undefined, session };
  };
  try {
    const first = await post(initialize(1));
    if (first.session) headers['mcp-session-id'] = first.session;
    await post(initialized);
    const list = await post(request(2, 'tools/list'));
    return summarize(first.reply ?? {}, list.reply ?? {});
  } catch (error) {
    return {
      ok: false,
      tools: [],
      error: signal.aborted
        ? 'The server did not answer within 20 seconds.'
        : redact((error as Error).message),
    };
  }
}

/** What a test would start or contact, shown to the reader before anything runs. */
export interface McpTarget {
  transport: Mcp['transport'];
  /** The command line or URL, with secret-looking text masked. */
  display: string;
  /** True when masking hid part of what will run. */
  masked: boolean;
  /** Environment variables the server receives, by name only. */
  references: string[];
  /** Binds a confirmation to this exact definition. */
  digest: string;
}

function referenced(values: string[]): string[] {
  const names = new Set<string>();
  for (const value of values) for (const match of value.matchAll(REFERENCE)) names.add(match[1]!);
  return [...names].sort();
}

export function mcpTarget(definition: Mcp): McpTarget {
  const raw =
    definition.transport === 'stdio'
      ? [definition.command ?? '', ...definition.args].join(' ')
      : (definition.url ?? '');
  const display = redact(raw);
  return {
    transport: definition.transport,
    display,
    masked: display !== raw,
    references: referenced([
      definition.command ?? '',
      definition.url ?? '',
      ...definition.args,
      ...Object.values(definition.env),
      ...Object.values(definition.headers),
    ]),
    digest: hash(JSON.stringify(definition)),
  };
}

export async function probeMcp(
  definition: Mcp,
  environment: Record<string, string | undefined> = process.env,
  timeoutMs = TIMEOUT_MS,
): Promise<McpProbe> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  if (definition.url && referenced([definition.url]).length)
    return {
      ok: false,
      tools: [],
      missing: [],
      error: 'This URL reads environment variables. Move secrets into headers before testing.',
      elapsedMs: elapsed(),
    };
  const { resolve, missing, blocked } = resolver(environment);
  for (const value of [
    definition.command ?? '',
    ...definition.args,
    ...Object.values(definition.env),
    ...Object.values(definition.headers),
  ])
    resolve(value);
  if (blocked.size)
    return {
      ok: false,
      tools: [],
      missing: [],
      error: `Rigshelf credentials are not passed to MCP servers: ${[...blocked].sort().join(', ')}.`,
      elapsedMs: elapsed(),
    };
  if (missing.size)
    return {
      ok: false,
      tools: [],
      missing: [...missing].sort(),
      error: 'Set the missing environment variables, then test again.',
      elapsedMs: elapsed(),
    };
  if (definition.transport === 'sse')
    return {
      ok: false,
      tools: [],
      missing: [],
      error: 'Legacy SSE servers cannot be tested here.',
      elapsedMs: elapsed(),
    };
  const signal = AbortSignal.timeout(timeoutMs);
  const result =
    definition.transport === 'stdio'
      ? await probeStdio(definition, resolve, signal)
      : await probeHttp(definition, resolve, signal);
  return { ...result, missing: [], elapsedMs: elapsed() };
}
