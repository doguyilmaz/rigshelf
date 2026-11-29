import { afterEach, expect, test } from 'bun:test';
import { link, mkdir, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AiFileInventory } from '../src/core/ai-files';
import { scan } from '../src/core/scanner';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function write(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await Bun.write(path, content);
}

async function writeSkill(directory: string, name: string) {
  await write(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: Use this guide for focused work.\n---\n\nRead the relevant code first.\n`,
  );
}

async function setup() {
  const data = await fixture();
  cleanups.push(data.cleanup);
  await write(join(data.project, 'package.json'), '{}');
  return data;
}

test('Kiro indexes direct JSON agents and CLI config in global and nested project contexts', async () => {
  const { store, home, project } = await setup();
  const local = join(project, 'packages/editor/.kiro');
  for (const root of [join(home, '.kiro'), local]) {
    await write(join(root, 'agents/reviewer.json'), '{"name":"reviewer"}');
    await write(join(root, 'agents/nested/ignored.json'), '{}');
    await write(join(root, 'agents/auth.json'), 'private agent credential');
    await symlink('auth.json', join(root, 'agents/linked.json'));
    await write(join(root, 'settings/cli.json'), 'private malformed config body');
  }
  const result = await scan(store, { roots: [project], globals: true, home });
  const global = store.get<AiFileInventory>('global-ai-inventory', 'main')!.files;
  const projectFiles = store.projects()[0]!.aiFileLocations!;
  const expected = [
    ['agents/reviewer.json', 'agent'],
    ['settings/cli.json', 'config'],
  ];
  expect(global.map((file) => [file.path, file.kind])).toEqual(expected);
  expect(projectFiles.map((file) => [file.path, file.kind])).toEqual(
    expected.map(([path, kind]) => [`packages/editor/.kiro/${path}`, kind]),
  );
  expect(
    [...global, ...projectFiles].every((file) => file.provider === 'kiro' && file.readOnly),
  ).toBe(true);
  expect(JSON.stringify({ global, projectFiles, result })).not.toContain(
    'private malformed config body',
  );
});

test('Grok inventories exact memory files with global scope along with bundled Skills and Agents', async () => {
  const { store, home, project } = await setup();
  const grok = join(home, '.grok');
  await write(join(grok, 'memory-v2/global/MEMORY.md'), 'private global memory');
  await write(join(grok, 'memory-v2/workspaces/project/MEMORY.md'), 'private workspace memory');
  await write(join(grok, 'memory-v2/workspaces/project/topic.md'), 'out of scope');
  await write(join(grok, 'memory-v2/workspaces/another/nested/MEMORY.md'), 'out of scope');
  await write(join(grok, 'memory-v2/workspaces/sessions/MEMORY.md'), 'private conversation');
  await symlink('project', join(grok, 'memory-v2/workspaces/alias'));
  await write(join(grok, 'bundled/agents/reviewer.md'), '# Review');
  await writeSkill(join(grok, 'bundled/skills/grok-guide'), 'grok-guide');

  await scan(store, { roots: [project], globals: true, home });
  const memories = store.projects()[0]!.documentLocations!;
  expect(memories).toHaveLength(2);
  expect(
    memories.every(
      (file) =>
        file.scope === 'global' &&
        file.provider === 'grok' &&
        file.kind === 'memory' &&
        file.readOnly,
    ),
  ).toBe(true);
  expect(memories.map((file) => file.relativePath)).toEqual([
    'memory-v2/global/MEMORY.md',
    'memory-v2/workspaces/project/MEMORY.md',
  ]);
  expect(memories[1]!.aliases).toHaveLength(1);
  expect(JSON.stringify(memories)).not.toContain('private workspace memory');
  expect(store.get<AiFileInventory>('global-ai-inventory', 'main')!.files).toEqual([
    expect.objectContaining({
      path: 'bundled/agents/reviewer.md',
      provider: 'grok',
      kind: 'agent',
    }),
  ]);
  expect(store.installations()).toEqual([
    expect.objectContaining({
      path: join(grok, 'bundled/skills/grok-guide'),
      provider: 'grok',
      scope: 'global',
    }),
  ]);
});

test('Antigravity discovers CLI and IDE roots and shares canonical Skill snapshots across aliases', async () => {
  const { store, home } = await setup();
  const cli = join(home, '.gemini/antigravity-cli');
  const ide = join(home, '.gemini/antigravity-ide');
  const legacy = join(home, '.gemini/antigravity');
  const shared = join(home, '.agents/skills/shared-guide');
  await writeSkill(shared, 'shared-guide');
  await writeSkill(join(cli, 'skills/cli-guide'), 'cli-guide');
  await writeSkill(join(cli, 'global_skills/cli-global-guide'), 'cli-global-guide');
  await writeSkill(join(ide, 'skills/ide-guide'), 'ide-guide');
  for (const root of [ide, legacy]) {
    await mkdir(join(root, 'global_skills'), { recursive: true });
    await symlink(shared, join(root, 'global_skills/shared-guide'));
  }
  await symlink(shared, join(ide, 'global_skills/duplicate-guide'));
  for (const root of [cli, ide]) await write(join(root, 'settings.json'), 'metadata only');
  await write(join(cli, 'mcp_config.json'), '');
  await write(join(ide, 'mcp_config.json'), '{"mcpServers":{"ide":{"command":"ide-server"}}}');

  const result = await scan(store, { roots: [], globals: true, home });
  expect(result.skills).toBe(6);
  expect(result.mcps).toBe(1);
  expect(result.skipped).toEqual([expect.stringContaining('Empty MCP configuration')]);
  const entries = store.entries().filter((entry) => entry.kind === 'skill');
  expect(entries.map((entry) => entry.name).sort()).toEqual([
    'cli-global-guide',
    'cli-guide',
    'ide-guide',
    'shared-guide',
  ]);
  const sharedEntry = entries.find((entry) => entry.name === 'shared-guide')!;
  expect(
    store
      .installations()
      .filter((item) => item.entryId === sharedEntry.id)
      .map((item) => item.provider)
      .sort(),
  ).toEqual(['agents', 'antigravity', 'antigravity']);
  const global = store.get<AiFileInventory>('global-ai-inventory', 'main')!.files;
  expect(
    global
      .filter((file) => file.kind === 'config' && file.provider === 'antigravity')
      .map((file) => file.sourcePath)
      .sort(),
  ).toEqual(
    [cli, ide]
      .flatMap((root) => [join(root, 'mcp_config.json'), join(root, 'settings.json')])
      .sort(),
  );
});

test('the requested XDG and CLI Skill homes are global and keep provider provenance', async () => {
  const { store, home, project, root } = await setup();
  const homes = [
    ['.config/agents', 'agents'],
    ['.config/crush', 'crush'],
    ['.config/goose', 'goose'],
    ['.codebuddy', 'codebuddy'],
    ['.commandcode', 'commandcode'],
    ['.kilocode', 'kilocode'],
    ['.qwen', 'qwen'],
    ['.zencoder', 'zencoder'],
    ['.copilot', 'copilot'],
  ] as const;
  for (const [directory, provider] of homes)
    await writeSkill(join(home, directory, 'skills', provider), `${provider}-guide`);
  await writeSkill(join(project, '.config/goose/skills/project-guide'), 'out-of-scope-project');
  await writeSkill(join(root, 'unapproved'), 'out-of-scope-external');
  await symlink(join(root, 'unapproved'), join(home, '.config/goose/skills/unapproved'));
  const result = await scan(store, { roots: [project], globals: true, home });
  expect(result.skills).toBe(homes.length);
  expect(result.skipped).toEqual([expect.stringContaining('External global skill link excluded')]);
  expect(
    store
      .installations()
      .map((item) => [item.path, item.provider, item.scope])
      .sort(),
  ).toEqual(
    homes
      .map(([directory, provider]) => [
        join(home, directory, 'skills', provider),
        provider,
        'global',
      ])
      .sort(),
  );
});

test('Claude Desktop, Copilot CLI and VS Code user configs import global sanitized MCP definitions', async () => {
  const { store, home, project } = await setup();
  const desktop = 'Library/Application Support/Claude/claude_desktop_config.json';
  const vscode = 'Library/Application Support/Code/User/mcp.json';
  const copilot = '.copilot/mcp-config.json';
  await write(
    join(home, desktop),
    '{"mcpServers":{"desktop":{"command":"desktop-server","env":{"API_TOKEN":"private-desktop-token"}}}}',
  );
  await write(
    join(home, copilot),
    '{"mcpServers":{"copilot":{"type":"local","command":"copilot-server","tools":["echo"]}}}',
  );
  await write(
    join(home, vscode),
    '{\n// User MCP configuration\n"servers":{"vscode":{"type":"http","url":"https://example.invalid/mcp","headers":{"Authorization":"private-vscode-token"}},},\n"mcpServers":{"ignored":{"command":"ignored"}},\n}',
  );
  await write(
    join(home, 'Library/Application Support/Code/User/profiles/other/mcp.json'),
    '{"servers":{"other":{"command":"ignored"}}}',
  );
  const projectOnly = await scan(store, { roots: [project], globals: false, home });
  expect(projectOnly.mcps).toBe(0);
  const result = await scan(store, { roots: [project], globals: true, home });
  expect(result.mcps).toBe(3);
  expect(result.skipped).toHaveLength(0);
  expect(
    store
      .installations()
      .map((item) => [item.path, item.provider, item.scope, item.storage])
      .sort(),
  ).toEqual(
    [
      [`${join(home, desktop)}#desktop`, 'claude', 'global', 'user-config'],
      [`${join(home, copilot)}#copilot`, 'copilot', 'global', 'user-config'],
      [`${join(home, vscode)}#vscode`, 'copilot', 'global', 'user-config'],
    ].sort(),
  );
  const entries = store.entries().map((entry) => store.entry(entry.id)!);
  expect(entries.find((entry) => entry.name === 'copilot')?.mcp?.allowedTools).toEqual(['echo']);
  expect(JSON.stringify(entries)).not.toMatch(/private-(desktop|vscode)-token/);
});

test('new MCP locations exclude private aliases and hard-linked configuration files', async () => {
  const { store, home } = await setup();
  const desktop = join(home, 'Library/Application Support/Claude/claude_desktop_config.json');
  const copilot = join(home, '.copilot/mcp-config.json');
  const runtime = join(
    home,
    'Library/Application Support/Claude/sessions/claude_desktop_config.json',
  );
  const credentials = join(home, '.copilot/auth.json');
  await write(runtime, '{"mcpServers":{"excluded":{"command":"ignore"}}}');
  await write(credentials, '{"mcpServers":{"excluded":{"command":"ignore"}}}');
  await symlink(runtime, desktop);
  await link(credentials, copilot);
  const result = await scan(store, { roots: [], globals: true, home });
  expect(result.mcps).toBe(0);
  expect(result.skipped).toEqual([
    expect.stringContaining('Non-configuration or private target excluded'),
    expect.stringContaining('MCP configuration could not be read'),
  ]);
  expect(store.installations()).toHaveLength(0);
});

test('Cursor CLI config is read-only metadata', async () => {
  const { store, home } = await setup();
  const path = join(home, '.cursor/cli-config.json');
  await write(path, 'private malformed config body');
  const result = await scan(store, { roots: [], globals: true, home });
  const inventory = store.get<AiFileInventory>('global-ai-inventory', 'main')!;
  expect(result.skipped).toHaveLength(0);
  expect(inventory.files).toEqual([
    expect.objectContaining({
      sourcePath: path,
      kind: 'config',
      provider: 'cursor',
      scope: 'global',
      readOnly: true,
    }),
  ]);
  expect(JSON.stringify(inventory)).not.toContain('private malformed config body');
});
