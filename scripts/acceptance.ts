/**
 * Acceptance pass against a COPY of a real data folder: starts the workbench on it and exercises
 * library coverage, kits, links, models, chat, Fix with AI and change reporting through the HTTP API.
 * It never applies updates, installs or AI proposals, so project folders stay untouched.
 *
 *   bun scripts/acceptance.ts <copied data dir> [--live-ai] [--ignored-project <folder name>]
 *
 * --provider/--model pick the runner for live checks (default claude-cli, haiku).
 * --ignored-project names a project whose agent folders are gitignored; its Skills must still appear.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { userAiRoots } from '../src/core/ai-config-roots';
import { defaultDataDirectory } from '../src/core/data-directory';
import { Store } from '../src/core/store';
import { startServer } from '../src/server';
import { freePort } from '../tests/helpers';

const directory = resolve(process.argv[2] ?? '');
const liveAi = process.argv.includes('--live-ai');
const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const provider = option('--provider') ?? 'claude-cli';
const model = option('--model') ?? 'haiku';
const ignoredFlag = process.argv.indexOf('--ignored-project');
const ignoredProject = ignoredFlag > 0 ? process.argv[ignoredFlag + 1] : undefined;
if (!process.argv[2] || !existsSync(directory)) throw new Error('Pass a copied data folder.');
if (directory === resolve(defaultDataDirectory()))
  throw new Error('Refusing to run against the live data folder; copy it first.');

const store = new Store(directory);
const port = freePort();
const server = startServer(store, port, { backgroundChecks: false });
const token = new URLSearchParams(new URL(server.accessUrl).hash.slice(1)).get('access')!;
const base = `http://127.0.0.1:${port}/api/v2`;
const headers = { 'x-rigshelf-token': token, 'content-type': 'application/json' };
const results: { check: string; ok: boolean; detail: string }[] = [];

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${base}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}
async function check(name: string, run: () => Promise<string>): Promise<void> {
  const started = performance.now();
  try {
    const detail = await run();
    results.push({
      check: name,
      ok: true,
      detail: `${detail} (${Math.round(performance.now() - started)} ms)`,
    });
  } catch (error) {
    results.push({
      check: name,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};

interface Page {
  items: {
    name: string;
    kind: string;
    provider?: string;
    scope: string;
    path?: string;
    shelves: string[];
  }[];
  total: number;
  counts: { kinds: Record<string, number>; shelves: Record<string, number> };
}

try {
  await check('Library covers every asset kind', async () => {
    const page = await call<Page>('assets?limit=1');
    const kinds = Object.entries(page.counts.kinds).filter(([, count]) => count > 0);
    assert(kinds.length >= 6, `only ${kinds.length} kinds`);
    return `${page.total} assets; ${kinds.map(([kind, count]) => `${kind} ${count}`).join(', ')}`;
  });
  await check('Every tool home is discovered', async () => {
    const found: string[] = [];
    for (const provider of [
      'claude',
      'codex',
      'kiro',
      'grok',
      'antigravity',
      'opencode',
      'gemini',
      'copilot',
      'cursor',
    ])
      if ((await call<Page>(`assets?provider=${provider}&limit=1`)).total) found.push(provider);
    // T3 and AIMS homes mostly link into ~/.claude and ~/.codex; their own files count once there.
    const roots = await userAiRoots(homedir(), []);
    for (const origin of ['t3', 'aims', 'environment'] as const) {
      const count = roots.filter((root) => root.origin === origin).length;
      if (count) found.push(`${origin} (${count} homes)`);
    }
    assert(found.length >= 6, `found ${found.join(', ')}`);
    return found.join(', ');
  });
  if (ignoredProject)
    await check('Gitignored project assets are included', async () => {
      const project = store.projects().find((item) => item.path.endsWith(`/${ignoredProject}`));
      assert(project, `${ignoredProject} is not a known project`);
      const installed = store
        .installations()
        .filter((item) => item.projectId === project?.id && item.path.includes('/.claude/skills/'))
        .map((item) => item.path.split('/').at(-1));
      assert(installed.length, 'no Skills found in its gitignored agent folders');
      const page = await call<Page & { items: { projectIds: string[] }[] }>(
        `assets?project=${encodeURIComponent(project?.id ?? '')}&limit=200`,
      );
      assert(
        installed.every((name) => page.items.some((item) => item.name === name)),
        'a gitignored Skill is missing from the project view',
      );
      return `${installed.length} gitignored Skills; project view lists ${page.total} assets`;
    });
  await check('Assets are grouped by purpose', async () => {
    const shelves = Object.entries((await call<Page>('assets?limit=1')).counts.shelves)
      .filter(([, count]) => count > 0)
      .sort((left, right) => right[1] - left[1]);
    assert(shelves.length >= 5, 'too few categories');
    return shelves
      .slice(0, 8)
      .map(([shelf, count]) => `${shelf} ${count}`)
      .join(', ');
  });
  await check('Kits per category are ready to install', async () => {
    const kits =
      await call<{ id: string; name: string; items?: unknown[]; count?: number }[]>('kits');
    assert(kits.length >= 3, 'fewer than three kits');
    return kits
      .slice(0, 6)
      .map((kit) => kit.name)
      .join(', ');
  });
  await check('Setup health finds problems without changing files', async () => {
    const issues = await call<{ kind: string }[]>('health');
    const kinds = new Map<string, number>();
    for (const issue of issues) kinds.set(issue.kind, (kinds.get(issue.kind) ?? 0) + 1);
    return `${issues.length} findings: ${[...kinds].map(([kind, count]) => `${kind} ${count}`).join(', ')}`;
  });
  await check('Inbox reports changes', async () => {
    const inbox = await call<{ counts: Record<string, number> }>('inbox');
    return JSON.stringify(inbox.counts);
  });
  await check('Installed copies have version status', async () => {
    const updates = await call<{ groups: unknown[]; counts: Record<string, number> }>('updates');
    return `${updates.groups.length} tracked families; ${JSON.stringify(updates.counts)}`;
  });
  await check('Add from link resolves the example links', async () => {
    const resolutions = await call<{ input: string; candidates: { label: string }[] }[]>(
      'link/resolve',
      {
        input: [
          'https://github.com/emilkowalski/skills',
          'https://skills.sh/expo/skills',
          'https://x.com/emilkowalski/status/2119406396160540738',
          'bunx skills add vercel-labs/agent-skills',
          'figma mcp',
          'https://github.com/travisvn/awesome-claude-skills',
        ].join('\n'),
      },
    );
    const summary = resolutions.map(
      (item) => `${item.input.slice(0, 40)} → ${item.candidates.length}`,
    );
    assert(
      resolutions.every((item) => item.candidates.length),
      summary.join('; '),
    );
    return summary.join('; ');
  });
  await check('Providers and live model lists', async () => {
    const { providers } = await call<{ providers: { id: string; available: boolean }[] }>(
      'ai/providers',
    );
    const ready = providers.filter((provider) => provider.available).map((provider) => provider.id);
    const lists: string[] = [];
    for (const id of ready.filter((id) =>
      ['claude-cli', 'codex-cli', 'opencode-cli', 'ollama'].includes(id),
    )) {
      const list = await call<string[]>(`ai/models?provider=${id}`);
      lists.push(
        `${id}: ${list.slice(0, 4).join(' / ')}${list.length > 4 ? ` +${list.length - 4}` : ''}`,
      );
    }
    assert(ready.length, 'no provider available');
    return `ready ${ready.join(', ')}; ${lists.join(', ')}`;
  });
  await check('Agents report changes through rigshelf report', async () => {
    const before = (await call<unknown[]>('reports')).length;
    const path = store.installations()[0]?.path;
    assert(path, 'no installed asset to report');
    const child = Bun.spawnSync(
      [
        process.execPath,
        resolve('src/cli.ts'),
        'report',
        path ?? '',
        '--action',
        'updated',
        '--name',
        'acceptance',
      ],
      { env: { ...process.env, RIGSHELF_DATA_DIR: directory } },
    );
    assert(child.exitCode === 0, child.stderr.toString());
    const reports = await call<{ name?: string; action: string }[]>('reports');
    assert(reports.length > before, 'the report did not reach the workbench');
    return `${reports[0]?.action} ${reports[0]?.name} reported from the CLI`;
  });
  if (liveAi) {
    await check(`Fix with AI rewrites text (${provider}, ${model})`, async () => {
      await call('ai/preferences', { tasks: { fix: { provider, model } } });
      const fixed = await call<{ text: string }>('ai/fix', {
        text: 'this skill help you to writing better commit message',
        instruction: 'Fix grammar only.',
      });
      assert(fixed.text.trim().length > 10, 'empty answer');
      return JSON.stringify(fixed.text.trim().slice(0, 120));
    });
    await check('Chat proposes a new Skill without writing it', async () => {
      const response = await fetch(`${base}/ai/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          provider,
          model,
          message:
            'Create a global Skill named commit-style that tells agents to write one-line lowercase conventional commits. Reply with the proposal only.',
        }),
      });
      const text = await response.text();
      const deltas = text
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { type: string; text?: string; message?: string });
      const error = deltas.find((event) => event.type === 'error');
      assert(!error, error?.message ?? 'chat error');
      const reply = deltas.map((event) => event.text ?? '').join('');
      assert(/rigshelf-create/.test(reply), 'no rigshelf-create proposal in the reply');
      return `${reply.length} characters with a rigshelf-create proposal`;
    });
    const proposal = async (message: string) => {
      const response = await fetch(`${base}/ai/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider, model, message }),
      });
      const reply = (await response.text())
        .split('\n')
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { text?: string }).text ?? '')
        .join('');
      const block = /```rigshelf-create\s*([\s\S]*?)```/.exec(reply)?.[1];
      assert(block, 'no rigshelf-create proposal in the reply');
      return JSON.parse(block ?? '{}') as Record<string, unknown>;
    };
    await check('Chat proposes an MCP server definition', async () => {
      const value = await proposal(
        'Create an MCP server definition for the GitHub MCP server, run with npx -y @modelcontextprotocol/server-github, token from GITHUB_TOKEN. Reply with the proposal only.',
      );
      assert(value.kind === 'mcp', `kind ${String(value.kind)}`);
      const definition = JSON.stringify(value.definition ?? {});
      assert(!/ghp_|github_pat_/.test(definition), 'a literal token leaked into the definition');
      return `${String(value.name)}: ${definition.slice(0, 120)}`;
    });
    await check('Chat bundles library Skills into a Plugin', async () => {
      const names = (await call<Page>('assets?kind=skill&scope=library&limit=2')).items.map(
        (item) => item.name,
      );
      const value = await proposal(
        `Bundle the library Skills ${names.join(' and ')} into a Plugin named starter-pack. Reply with the proposal only.`,
      );
      assert(value.kind === 'plugin', `kind ${String(value.kind)}`);
      return `${String(value.name)} with ${JSON.stringify(value.skills)}`;
    });
    await check('Chat proposes an edit to an attached asset without saving it', async () => {
      const target = (
        await call<Page & { items: { id: string; name: string }[] }>(
          'assets?kind=skill&scope=library&limit=1',
        )
      ).items[0];
      assert(target, 'no library Skill to attach');
      const before = store.entries(true).length;
      const response = await fetch(`${base}/ai/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          provider,
          model,
          attached: [target?.id],
          message:
            'Rewrite the attached Skill description to be one short sentence. Reply with the edit proposal only.',
        }),
      });
      const reply = (await response.text())
        .split('\n')
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { text?: string }).text ?? '')
        .join('');
      assert(/rigshelf-edit/.test(reply), 'no rigshelf-edit proposal in the reply');
      assert(store.entries(true).length === before, 'the library changed before applying');
      return `edit proposal for ${target?.name}; library unchanged until applied`;
    });
  }
} finally {
  await server.stop(true);
  store.close();
}
for (const result of results)
  process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'}  ${result.check}: ${result.detail}\n`);
process.exitCode = results.every((result) => result.ok) ? 0 : 1;
