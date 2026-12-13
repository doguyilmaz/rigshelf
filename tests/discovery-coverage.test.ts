import { afterEach, expect, test } from 'bun:test';
import { link, mkdir, rm, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Effect } from 'effect';
import type { AiFileInventory } from '../src/core/ai-files';
import { projectDocument } from '../src/core/documents';
import { saveSkill } from '../src/core/ingest';
import { createPlan, executePlan } from '../src/core/planner';
import { InventoryScan, scanSingleProject } from '../src/core/scan-lifecycle';
import { scan } from '../src/core/scanner';
import { startServer } from '../src/server';
import { Catalog } from '../src/services/Catalog';
import { Installer } from '../src/services/Installer';
import { fixture, freePort } from './helpers';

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

test('workspace parent folders with .claude or CLAUDE.md still discover child git repositories and gitignored AI assets', async () => {
  const { store, home, root } = await setup();
  const workspace = join(root, 'Developer');
  await write(join(workspace, '.claude/settings.local.json'), '{}');
  await write(join(workspace, 'CLAUDE.md'), 'Workspace scratch note.');
  const repo = join(workspace, 'ignored-skills-fixture');
  await mkdir(join(repo, '.git'), { recursive: true });
  await write(join(repo, '.gitignore'), '*\n.claude/\n.agents/\n.opencode/\nCLAUDE.local.md\n');
  await writeSkill(join(repo, '.claude/skills/expo-skill'), 'expo-skill');
  await writeSkill(join(repo, '.opencode/skill/api-skill'), 'api-skill');
  await write(join(repo, 'CLAUDE.local.md'), 'Private project instructions.');
  await write(join(repo, '.cursor/rules/style.mdc'), 'Always use tokens.');

  const result = await scan(store, { roots: [workspace], globals: false, home });
  expect(result.skipped).toEqual([]);
  expect(store.projects().map((item) => item.path)).toEqual([repo]);
  expect(
    store
      .entries()
      .filter((entry) => entry.kind === 'skill')
      .map((entry) => entry.name)
      .sort(),
  ).toEqual(['api-skill', 'expo-skill']);
  const paths = store.projects()[0]!.documentLocations!.map((file) => file.path);
  expect(paths).toContain('CLAUDE.local.md');
  expect(paths).toContain('.cursor/rules/style.mdc');
});

test('project-only scans canonicalize symlinked project roots, follow links to verified user skill homes, and read skills-lock.json outside home', async () => {
  const { store, home, root } = await setup();
  await writeSkill(join(home, '.agents/skills/shared-skill'), 'shared-skill');
  const realProject = join(root, 'external-volume/my-app');
  await write(join(realProject, 'package.json'), '{}');
  await write(join(realProject, '.gitignore'), '*');
  await write(
    join(realProject, 'skills-lock.json'),
    JSON.stringify({
      skills: {
        'local-skill': { source: 'acme/local-skills', ref: 'v2.1.0' },
      },
    }),
  );
  await writeSkill(join(realProject, '.agents/skills/local-skill'), 'local-skill');
  await mkdir(join(realProject, '.claude/skills'), { recursive: true });
  await symlink(
    join(home, '.agents/skills/shared-skill'),
    join(realProject, '.claude/skills/shared-skill'),
  );
  const linkedProject = join(root, 'linked-app');
  await symlink(realProject, linkedProject);

  const result = await scan(store, { roots: [linkedProject], globals: false, home });
  expect(result.skipped).toEqual([]);
  const skills = store.entries().filter((entry) => entry.kind === 'skill');
  expect(skills.map((entry) => entry.name).sort()).toEqual(['local-skill', 'shared-skill']);
  const locked = skills.find((entry) => entry.name === 'local-skill')!;
  expect(locked.upstreamRef).toBe('v2.1.0');
  expect(store.get<{ url: string }>('source', locked.sourceId)?.url).toBe(
    'https://github.com/acme/local-skills',
  );
});

test('POST /api/v2/project-scan inventories an unconfigured gitignored project on demand without touching global state', async () => {
  const data = await setup();
  await writeSkill(join(data.home, '.claude/skills/untouched-global'), 'untouched-global');
  const target = join(data.root, 'standalone-target');
  await write(join(target, 'package.json'), '{"name":"standalone-target"}');
  await write(join(target, '.gitignore'), '*');
  await writeSkill(join(target, '.agents/skills/gitignored-skill'), 'gitignored-skill');
  await write(join(target, 'CLAUDE.local.md'), 'Local gitignored guidance.');
  await write(
    join(target, '.mcp.json'),
    JSON.stringify({ mcpServers: { localdb: { command: 'sqlite-mcp' } } }),
  );
  data.store.put('settings', {
    id: 'main',
    ...data.store.settings(),
    roots: [],
    scanGlobals: false,
  });
  const server = startServer(data.store, freePort(), { backgroundChecks: false });
  cleanups.unshift(async () => {
    await server.stop(true);
  });
  const token = new URLSearchParams(new URL(server.accessUrl).hash.slice(1)).get('access')!;
  const origin = new URL(server.accessUrl).origin;
  const response = await fetch(`${origin}/api/v2/project-scan`, {
    method: 'POST',
    headers: { 'x-rigshelf-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ projectPath: target }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { projects: number; skills: number; mcps: number };
  expect(body.projects).toBe(1);
  expect(body.skills).toBe(1);
  expect(body.mcps).toBe(1);
  expect(
    data.store
      .entries()
      .map((entry) => entry.name)
      .sort(),
  ).toEqual(['gitignored-skill', 'localdb']);
  const discovered = data.store.projects().find((item) => item.path === target)!;
  expect(discovered.documents).toContain('CLAUDE.local.md');
});

test('setup rollback retains pre-existing unmanaged project Skills in catalog inventory', async () => {
  const data = await setup();
  await writeSkill(join(data.project, '.claude/skills/preexisting'), 'preexisting');
  await scan(data.store, { roots: [data.project], globals: false, home: data.home });
  const entry = data.store.entries().find((item) => item.name === 'preexisting')!;
  expect(data.store.installations()).toHaveLength(1);

  const plan = await createPlan(data.store, {
    projectPath: data.project,
    providers: ['claude'],
    entryIds: [entry.id],
    replaceExisting: true,
  });
  await executePlan(data.store, plan.id, 'apply');
  expect(data.store.installations().some((item) => item.entryId === entry.id)).toBe(true);

  await executePlan(data.store, plan.id, 'rollback');
  expect(
    data.store.installations().some((item) => item.path.endsWith('.claude/skills/preexisting')),
  ).toBe(true);
});

test('whole linked .claude/skills collections keep authorization across recursion and null lockfiles do not fail import', async () => {
  const { store, home, project } = await setup();
  await writeSkill(join(home, '.agents/skills/alpha-skill'), 'alpha-skill');
  await writeSkill(join(home, '.agents/skills/beta-skill'), 'beta-skill');
  await write(join(project, '.skill-lock.json'), 'null');
  await mkdir(join(project, '.claude'), { recursive: true });
  await symlink(join(home, '.agents/skills'), join(project, '.claude/skills'));

  const result = await scan(store, { roots: [project], globals: false, home });
  expect(result.skipped).toEqual([]);
  expect(
    store
      .entries()
      .filter((entry) => entry.kind === 'skill')
      .map((entry) => entry.name)
      .sort(),
  ).toEqual(['alpha-skill', 'beta-skill']);
});

test('nested independent Git repositories keep ownership of their Skills and MCPs when parent is scanned', async () => {
  const { store, home, root } = await setup();
  const parent = join(root, 'parent-app');
  const child = join(parent, 'nested-repo');
  await write(join(parent, 'package.json'), '{"name":"parent-app"}');
  await writeSkill(join(parent, '.claude/skills/parent-skill'), 'parent-skill');
  await mkdir(join(child, '.git'), { recursive: true });
  await write(join(child, 'package.json'), '{"name":"nested-repo"}');
  await writeSkill(join(child, '.claude/skills/child-skill'), 'child-skill');

  await scan(store, { roots: [child], globals: false, home });
  const childProject = store.projects().find((item) => item.path === child)!;
  expect(store.installations().find((item) => item.path.endsWith('child-skill'))?.projectId).toBe(
    childProject.id,
  );

  await scan(store, { roots: [parent], globals: false, home });
  expect(store.installations().find((item) => item.path.endsWith('child-skill'))?.projectId).toBe(
    childProject.id,
  );
});

test('project-only scans preserve global Plugin observations and InventoryScan.run settles before returning', async () => {
  const { store, home, project } = await setup();
  const customClaude = join(project, 'shared-claude-config');
  await write(
    join(customClaude, 'settings.json'),
    JSON.stringify({ enabledPlugins: { 'demo@acme': true } }),
  );
  store.put('settings', {
    id: 'main',
    ...store.settings(),
    aiConfigRoots: [{ path: customClaude, provider: 'claude' }],
  });
  await scan(store, { roots: [project], globals: true, home });
  expect(store.installations().some((item) => item.plugin && item.scope === 'global')).toBe(true);

  await rm(join(customClaude, 'settings.json'));
  const coordinator = new InventoryScan(store);
  await coordinator.run(() => scan(store, { roots: [project], globals: false, home }));
  await coordinator.run(() => scan(store, { roots: [project], globals: false, home }));
  expect(store.installations().some((item) => item.plugin && item.scope === 'global')).toBe(true);
});

test('Installer compares supporting files and preflights conflicts before writing SKILL.md', async () => {
  const data = await setup();
  await scan(data.store, { roots: [data.project], globals: false, home: data.home });
  const project = data.store.projects()[0]!;
  const body = '---\nname: helper-bundle\ndescription: Bundle test.\n---\nUse scripts.\n';
  const entry = saveSkill(
    data.store,
    body,
    [
      { path: 'SKILL.md', content: Buffer.from(body).toString('base64'), executable: false },
      {
        path: 'scripts/run.sh',
        content: Buffer.from('echo v2\n').toString('base64'),
        executable: true,
      },
    ],
    {
      id: 'bundle-src',
      name: 'bundle-src',
      url: '',
      type: 'local',
      recipe: '',
      status: 'unchecked',
      notes: '',
    },
  );
  const targetDir = join(data.project, '.claude/skills/helper-bundle');
  await write(join(targetDir, 'SKILL.md'), body);
  await write(join(targetDir, 'scripts/run.sh'), 'echo v1\n');

  const runInstall = (overwrite?: boolean) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const installer = yield* Installer;
        return yield* installer.installSkill(
          entry.id,
          { scope: 'project', projectId: project.id, agents: ['claude'] },
          { overwrite },
        );
      }).pipe(Effect.provide(Installer.layer), Effect.provide(Catalog.layer(data.store))),
    );

  const conflict = await runInstall(false);
  expect(conflict.unchanged).toEqual([]);
  expect(conflict.conflicts).toEqual([targetDir]);
  expect(await Bun.file(join(targetDir, 'scripts/run.sh')).text()).toBe('echo v1\n');

  const updated = await runInstall(true);
  expect(updated.written).toEqual([targetDir]);
  expect(await Bun.file(join(targetDir, 'scripts/run.sh')).text()).toBe('echo v2\n');

  const unchanged = await runInstall(false);
  expect(unchanged.unchanged).toEqual([targetDir]);
});

test('Roo streamable-http MCP, path-based command documents, malformed locks and nested git repos work cleanly', async () => {
  const { store, home, root } = await setup();
  const parent = join(root, 'parent-repo');
  const nested = join(parent, 'apps/nested-repo');
  const explicit = join(root, 'explicit-folder');
  await mkdir(join(parent, '.git'), { recursive: true });
  await mkdir(join(nested, '.git'), { recursive: true });
  await mkdir(join(explicit, 'child-git/.git'), { recursive: true });

  await write(
    join(parent, '.roo/mcp.json'),
    JSON.stringify({
      mcpServers: { rooRemote: { type: 'streamable-http', url: 'https://example.com/mcp' } },
    }),
  );
  await write(join(parent, '.claude/commands/px-review.md'), 'Run focused review.');
  await write(
    join(parent, 'skills-lock.json'),
    JSON.stringify({
      skills: { 'parent-skill': { source: 'acme/skills', skillPath: 123, ref: 456 } },
    }),
  );
  await writeSkill(join(parent, '.claude/skills/parent-skill'), 'parent-skill');
  await writeSkill(join(nested, '.claude/skills/nested-skill'), 'nested-skill');
  await writeSkill(join(explicit, '.claude/skills/explicit-skill'), 'explicit-skill');

  await scanSingleProject(store, explicit);
  await scan(store, { roots: [root], globals: false, home });

  const parentProj = store.projects().find((item) => item.path === parent)!;
  const nestedProj = store.projects().find((item) => item.path === nested)!;
  const explicitProj = store.projects().find((item) => item.path === explicit)!;
  expect(parentProj).toBeDefined();
  expect(nestedProj).toBeDefined();
  expect(explicitProj.inventoryWarnings ?? []).toEqual([]);
  expect(store.entries().some((entry) => entry.kind === 'mcp' && entry.name === 'rooRemote')).toBe(
    true,
  );
  expect(store.installations().find((item) => item.path.endsWith('nested-skill'))?.projectId).toBe(
    nestedProj.id,
  );

  const doc = await projectDocument(store, {
    projectId: parentProj.id,
    path: '.claude/commands/px-review.md',
  });
  expect(doc.content).toBe('Run focused review.');
});
