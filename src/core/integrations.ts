import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { cliLauncher } from '../services/ai/cli';
import { brand } from './brand';
import { hash } from './safety';
import type { Store } from './store';

export type Run = (argv: string[]) => Promise<{ code: number; stdout: string; stderr?: string }>;
/** `unknown`: the agent CLI answered, but not in a way that proves Rigshelf is absent. */
export type IntegrationState = 'connected' | 'missing' | 'unknown' | 'no-cli';
/** `scope` names the CLI and config folder the connection was made in. */
export type IntegrationRecord = { id: string; agent: string; registeredAt: string; scope: string };

type Integration = {
  agent: string;
  label: string;
  command: string;
  /** What the agent gets: the plugin brings the MCP server, the Skill and the report hook. */
  provides: string;
  /** The agent's config folder under HOME, and the variable that overrides it; part of the record's scope. */
  configFolder: string;
  configVariable?: string;
  check: string[];
  /** Reads the check's answer; undefined when it cannot be read. Only exit 0 is read unless `anyExit`. */
  connected: (output: string, code: number, errors: string) => boolean | undefined;
  anyExit?: boolean;
  install: string[][];
  /** When the first install step fails, this must show it is already in place before going on. */
  prepared?: { check: string[]; ready: (output: string) => boolean | undefined };
  refresh?: string[][];
};

const PLUGIN = `${brand.slug}@${brand.slug}`;
const REPOSITORY = 'doguyilmaz/rigshelf';
const SERVER = [brand.command, 'mcp'];

function parsed(output: string): unknown {
  try {
    return JSON.parse(output);
  } catch {
    return undefined;
  }
}

/** Whether a JSON list has an enabled item whose `key` is `value`; undefined when it is not a list. */
function listsName(
  output: string,
  key: 'id' | 'name',
  value: string,
  extra: (item: Record<string, unknown>) => boolean = () => true,
): boolean | undefined {
  const list = parsed(output);
  if (!Array.isArray(list)) return undefined;
  const matches = list.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === 'object' && (item as Record<string, unknown>)[key] === value,
  );
  // A disabled entry was turned off on purpose; report it as unreadable so nothing rewrites it.
  if (matches.some((record) => record.enabled === false)) return undefined;
  return matches.some(extra);
}

export const integrations: Integration[] = [
  {
    agent: 'claude',
    configFolder: '.claude',
    label: 'Claude Code',
    command: 'claude',
    provides: 'plugin (MCP server, Skill, change reports)',
    configVariable: 'CLAUDE_CONFIG_DIR',
    check: ['plugin', 'list', '--json'],
    connected: (output) => listsName(output, 'id', PLUGIN),
    install: [
      ['plugin', 'marketplace', 'add', REPOSITORY],
      ['plugin', 'install', PLUGIN],
    ],
    prepared: {
      check: ['plugin', 'marketplace', 'list', '--json'],
      ready: (output) => listsName(output, 'name', brand.slug, (item) => item.repo === REPOSITORY),
    },
    refresh: [
      ['plugin', 'marketplace', 'update', brand.slug],
      ['plugin', 'update', PLUGIN],
    ],
  },
  {
    agent: 'codex',
    configFolder: '.codex',
    label: 'Codex',
    command: 'codex',
    provides: 'MCP server',
    configVariable: 'CODEX_HOME',
    check: ['mcp', 'list', '--json'],
    connected: (output) => listsName(output, 'name', brand.slug),
    install: [['mcp', 'add', brand.slug, '--', ...SERVER]],
  },
  {
    agent: 'kiro',
    configFolder: '.kiro',
    label: 'Kiro',
    command: 'kiro-cli',
    provides: 'MCP server',
    // `mcp list` shows agent configs only; `mcp status` finds a server in the global settings too.
    check: ['mcp', 'status', '--name', brand.slug],
    anyExit: true,
    connected: (_output, code, errors) =>
      code === 0 ? true : /No MCP server named/.test(errors) ? false : undefined,
    install: [
      [
        'mcp',
        'add',
        '--name',
        brand.slug,
        '--scope',
        'global',
        '--command',
        brand.command,
        '--args',
        'mcp',
      ],
    ],
  },
  {
    agent: 'grok',
    configFolder: '.grok',
    label: 'Grok CLI',
    command: 'grok',
    provides: 'MCP server',
    check: ['mcp', 'list', '--json'],
    connected: (output) => listsName(output, 'name', brand.slug),
    install: [['mcp', 'add', '--scope', 'user', brand.slug, ...SERVER]],
  },
];

/** Agents whose CLI cannot add a server without a prompt; `rigshelf connection` prints their settings. */
export const manualAgents = [
  { agent: 'opencode', label: 'OpenCode', command: 'opencode' },
  { agent: 'antigravity', label: 'Antigravity', command: 'agy' },
];

export const runCommand: Run = async (argv) => {
  const child = Bun.spawn(argv, {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, NO_COLOR: '1' },
  });
  const timer = setTimeout(() => child.kill(), 60_000);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
};

function launch(integration: Integration, args: string[]): string[] {
  return [...cliLauncher(integration.command), ...args];
}

export async function integrationState(
  integration: Integration,
  run: Run = runCommand,
  which: (command: string) => string | null = onPath,
): Promise<IntegrationState> {
  return which(integration.command) ? readState(integration, run) : 'no-cli';
}

async function readState(integration: Integration, run: Run): Promise<IntegrationState> {
  const result = await run(launch(integration, integration.check)).catch(() => undefined);
  if (!result || (result.code !== 0 && !integration.anyExit)) return 'unknown';
  const connected = integration.connected(result.stdout, result.code, result.stderr ?? '');
  return connected === undefined ? 'unknown' : connected ? 'connected' : 'missing';
}

/** Finds a command on the current PATH, read at call time. */
export function onPath(command: string): string | null {
  return Bun.which(command, { PATH: process.env.PATH ?? '' });
}

export function integrationScope(
  integration: Integration,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const override = integration.configVariable && environment[integration.configVariable];
  const folder = resolve(override || join(environment.HOME ?? homedir(), integration.configFolder));
  return `${cliLauncher(integration.command, environment).join(' ')}|${folder}`;
}

/** Why an agent's settings could not be read, as advice the user can act on. */
export function unreadableAdvice(
  integration: Integration,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const variable = integration.configVariable;
  const folder = variable && environment[variable];
  if (folder && !existsSync(folder))
    return `${variable} points to a folder that does not exist; create it or unset ${variable}.`;
  return `Check that \`${integration.command}\` runs and is signed in.`;
}

export function recordedIntegrations(store: Store): IntegrationRecord[] {
  return store.list<IntegrationRecord>('integration');
}

/**
 * Connects one agent through its own CLI and records it, so `update` restores only what Rigshelf
 * added. Returns the commands that ran.
 */
export async function connectIntegration(
  store: Store,
  integration: Integration,
  run: Run = runCommand,
): Promise<string[]> {
  const ran: string[] = [];
  const failed = (argv: string[], code: number) =>
    new Error(`${integration.label}: \`${argv.join(' ')}\` failed (exit ${code}).`);
  for (const [index, args] of integration.install.entries()) {
    const argv = launch(integration, args);
    const result = await run(argv);
    ran.push(argv.join(' '));
    if (result.code === 0) continue;
    if (index !== 0 || !integration.prepared) throw failed(argv, result.code);
    const check = await run(launch(integration, integration.prepared.check));
    if (check.code !== 0 || !integration.prepared.ready(check.stdout))
      throw failed(argv, result.code);
  }
  if ((await readState(integration, run)) !== 'connected')
    throw new Error(
      `${integration.label}: the CLI finished, but Rigshelf is not listed afterwards.`,
    );
  const scope = integrationScope(integration);
  store.put<IntegrationRecord>('integration', {
    id: `${integration.agent}-${hash(scope).slice(0, 12)}`,
    agent: integration.agent,
    registeredAt: new Date().toISOString(),
    scope,
  });
  return ran;
}

/** Brings a connected agent's copy up to date; agents without a refresh step stay as they are. */
export async function refreshIntegration(
  integration: Integration,
  run: Run = runCommand,
): Promise<string[]> {
  const ran: string[] = [];
  for (const args of integration.refresh ?? []) {
    const argv = launch(integration, args);
    const result = await run(argv);
    if (result.code !== 0)
      throw new Error(`${integration.label}: \`${argv.join(' ')}\` failed (exit ${result.code}).`);
    ran.push(argv.join(' '));
  }
  return ran;
}

export type IntegrationStatus = {
  agent: string;
  label: string;
  provides: string;
  state: IntegrationState | 'manual';
  /** Connected by Rigshelf from this account and config folder, so `update` repairs it. */
  managed: boolean;
  command: string;
};

function statusOf(
  store: Store,
  integration: Integration,
  state: IntegrationState,
): IntegrationStatus {
  return {
    agent: integration.agent,
    label: integration.label,
    provides: integration.provides,
    state,
    managed: recordedIntegrations(store).some(
      (record) =>
        record.agent === integration.agent && record.scope === integrationScope(integration),
    ),
    command: `rigshelf init --agents ${integration.agent}`,
  };
}

export async function integrationStatuses(
  store: Store,
  run: Run = runCommand,
  which: (command: string) => string | null = onPath,
): Promise<IntegrationStatus[]> {
  const automatic = await Promise.all(
    integrations.map(async (integration) =>
      statusOf(store, integration, await integrationState(integration, run, which)),
    ),
  );
  const manual = manualAgents
    .filter((agent) => which(agent.command))
    .map((agent) => ({
      agent: agent.agent,
      label: agent.label,
      provides: 'MCP server',
      state: 'manual' as const,
      managed: false,
      command: `rigshelf connection --agents ${agent.agent}`,
    }));
  return [...automatic, ...manual];
}

const connecting = new Map<string, Promise<IntegrationStatus>>();

/**
 * Connects one agent on an explicit request; an agent that is already connected is left as it is.
 * Requests for the same agent and config folder share one run.
 */
export function connectAgent(
  store: Store,
  agent: string,
  run: Run = runCommand,
  which: (command: string) => string | null = onPath,
): Promise<IntegrationStatus> {
  const integration = integrations.find((item) => item.agent === agent);
  if (!integration) return Promise.reject(new Error(`Rigshelf cannot connect ${agent} by itself.`));
  const key = `${agent}|${integrationScope(integration)}`;
  const pending = connecting.get(key);
  if (pending) return pending;
  const task = (async () => {
    const state = await integrationState(integration, run, which);
    if (state === 'no-cli') throw new Error(`\`${integration.command}\` is not installed.`);
    if (state === 'unknown')
      throw new Error(
        `Could not read ${integration.label} settings. Check that \`${integration.command}\` runs and is signed in.`,
      );
    if (state === 'missing') await connectIntegration(store, integration, run);
    return statusOf(store, integration, 'connected');
  })().finally(() => connecting.delete(key));
  connecting.set(key, task);
  return task;
}
