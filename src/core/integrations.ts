import { cliLauncher } from '../services/ai/cli';
import { brand } from './brand';
import type { Store } from './store';

export type Run = (argv: string[]) => Promise<{ code: number; stdout: string }>;
export type IntegrationState = 'connected' | 'missing' | 'no-cli' | 'manual';
export type IntegrationRecord = { id: string; registeredAt: string };

type Integration = {
  agent: string;
  label: string;
  command: string;
  /** What the agent gets: the plugin brings the MCP server, the Skill and the report hook. */
  provides: string;
  check: string[];
  connected: (output: string) => boolean;
  install: string[][];
  refresh?: string[][];
};

const PLUGIN = `${brand.slug}@${brand.slug}`;
const SERVER = [brand.command, 'mcp'];

function parsed(output: string): unknown {
  try {
    return JSON.parse(output);
  } catch {
    return undefined;
  }
}

function listsName(output: string, key: 'id' | 'name', value: string): boolean {
  const list = parsed(output);
  return (
    Array.isArray(list) &&
    list.some(
      (item) =>
        item && typeof item === 'object' && (item as Record<string, unknown>)[key] === value,
    )
  );
}

export const integrations: Integration[] = [
  {
    agent: 'claude',
    label: 'Claude Code',
    command: 'claude',
    provides: 'plugin (MCP server, Skill, change reports)',
    check: ['plugin', 'list', '--json'],
    connected: (output) => listsName(output, 'id', PLUGIN),
    install: [
      ['plugin', 'marketplace', 'add', 'doguyilmaz/rigshelf'],
      ['plugin', 'install', PLUGIN],
    ],
    refresh: [
      ['plugin', 'marketplace', 'update', brand.slug],
      ['plugin', 'update', PLUGIN],
    ],
  },
  {
    agent: 'codex',
    label: 'Codex',
    command: 'codex',
    provides: 'MCP server',
    check: ['mcp', 'list', '--json'],
    connected: (output) => listsName(output, 'name', brand.slug),
    install: [['mcp', 'add', brand.slug, '--', ...SERVER]],
  },
  {
    agent: 'kiro',
    label: 'Kiro',
    command: 'kiro-cli',
    provides: 'MCP server',
    check: ['mcp', 'list', 'global'],
    connected: (output) => new RegExp(`•\\s+${brand.slug}\\s`).test(output),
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
    const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    return { code, stdout };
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
  which: (command: string) => string | null = Bun.which,
): Promise<IntegrationState> {
  if (!which(integration.command)) return 'no-cli';
  const result = await run(launch(integration, integration.check)).catch(() => undefined);
  return result?.code === 0 && integration.connected(result.stdout) ? 'connected' : 'missing';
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
  for (const [index, args] of integration.install.entries()) {
    const argv = launch(integration, args);
    const result = await run(argv);
    ran.push(argv.join(' '));
    // A marketplace that is already added reports an error; the install that follows decides.
    const tolerated = index === 0 && integration.install.length > 1;
    if (result.code !== 0 && !tolerated)
      throw new Error(`${integration.label}: \`${argv.join(' ')}\` failed (exit ${result.code}).`);
  }
  store.put<IntegrationRecord>('integration', {
    id: integration.agent,
    registeredAt: new Date().toISOString(),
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
    await run(argv);
    ran.push(argv.join(' '));
  }
  return ran;
}
