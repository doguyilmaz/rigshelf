import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect, Layer, ManagedRuntime } from 'effect';
import { createCustomSkill } from '../src/core/ingest';
import type { Project } from '../src/core/model';
import { cliInvocation, parseModelList, transcript } from '../src/services/ai/cli';
import { Catalog } from '../src/services/Catalog';
import { Installer } from '../src/services/Installer';
import { parseReply } from '../web/assistant/stream';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test('turns fenced proposals into edit and create blocks and keeps invalid JSON visible', () => {
  const blocks = parseReply(
    'Here you go.\n```rigshelf-edit\n{"target":"rule:style","content":"New text"}\n```\nAnd a new one:\n```rigshelf-create\n{"kind":"skill","name":"commit-style","description":"Use when writing commits","body":"Short lines.","tags":["git"]}\n```\n```rigshelf-edit\n{broken\n```',
  );
  expect(blocks.map((block) => block.type)).toEqual(['text', 'edit', 'text', 'create', 'invalid']);
  expect(blocks[1]).toEqual({ type: 'edit', target: 'rule:style', content: 'New text' });
});

test('builds stateless CLI prompts with the system text and the whole conversation', () => {
  const prompt = transcript(
    [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'List skills' },
    ],
    'System rules',
  );
  expect(prompt.startsWith('System rules')).toBe(true);
  expect(prompt).toContain('User:\nList skills');
  const claude = cliInvocation('claude-cli', 'haiku', [{ role: 'user', content: 'x' }], 'sys');
  expect(claude.args).toContain('--no-session-persistence');
  expect(claude.args).toContain('--strict-mcp-config');
  expect(claude.stdin).toBe('x');
  const codex = cliInvocation('codex-cli', '', [{ role: 'user', content: 'x' }], 'sys');
  expect(codex.args).toEqual(
    expect.arrayContaining(['exec', '--json', 'read-only', '--ephemeral']),
  );
  expect(codex.args).not.toContain('-m');
});

test('parses model listings from different CLIs', () => {
  expect(
    parseModelList('Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n'),
  ).toEqual(['gemini-4-neon-high']);
  expect(
    parseModelList('Available models (* = default):\n\n* auto   1.00x credits\n  grok-5  2x\n'),
  ).toEqual(['auto', 'grok-5']);
  expect(
    parseModelList(
      'You are logged in with example.com.\n\nDefault model: grok-4.7\n\nAvailable models:\n  * grok-4.7 (default)\n  - grok-4.6\n',
    ),
  ).toEqual(['grok-4.7', 'grok-4.6']);
});

test('installs a Skill into project agent folders and refuses to overwrite a different copy', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const project: Project = {
    id: 'demo',
    name: 'demo',
    path: data.project,
    stacks: [],
    dependencies: [],
    providers: [],
    documents: [],
    detectedAt: '',
    requirements: '',
  };
  data.store.put('project', project);
  const entry = createCustomSkill(data.store, {
    name: 'commit-style',
    description: 'Use when writing commit messages.',
    body: 'Write one short line.',
    tags: [],
  });
  const runtime = ManagedRuntime.make(
    Installer.layer.pipe(Layer.provide(Catalog.layer(data.store))),
  );
  cleanups.push(() => runtime.dispose());
  const install = (overwrite = false) =>
    runtime.runPromise(
      Installer.use((installer) =>
        installer.installSkill(
          entry.id,
          { scope: 'project', projectId: 'demo', agents: ['claude', 'codex'] },
          { overwrite },
        ),
      ),
    );
  const first = await install();
  expect(first.written).toHaveLength(2);
  expect(
    await readFile(join(data.project, '.claude/skills/commit-style/SKILL.md'), 'utf8'),
  ).toContain('Write one short line.');
  expect((await install()).unchanged).toHaveLength(2);
  await mkdir(join(data.project, '.agents/skills/commit-style'), { recursive: true });
  await writeFile(join(data.project, '.agents/skills/commit-style/SKILL.md'), 'my own edit');
  const second = await install();
  expect(second.conflicts).toEqual([join(data.project, '.agents/skills/commit-style')]);
  expect(await readFile(join(data.project, '.agents/skills/commit-style/SKILL.md'), 'utf8')).toBe(
    'my own edit',
  );
  const outside = await mkdtemp(join(tmpdir(), 'rigshelf-outside-'));
  await mkdir(join(data.project, '.kiro/skills'), { recursive: true });
  await symlink(outside, join(data.project, '.kiro/skills/commit-style'));
  const linked = await runtime.runPromise(
    Installer.use((installer) =>
      installer.installSkill(
        entry.id,
        { scope: 'project', projectId: 'demo', agents: ['kiro'] },
        { overwrite: true },
      ),
    ),
  );
  expect(linked.conflicts).toEqual([join(data.project, '.kiro/skills/commit-style')]);
  expect(await Bun.file(join(outside, 'SKILL.md')).exists()).toBe(false);
  const refused = await runtime.runPromise(
    Installer.use((installer) =>
      installer.installSkill(entry.id, {
        scope: 'project',
        projectId: 'missing',
        agents: ['claude'],
      }),
    ).pipe(Effect.flip),
  );
  expect(refused.message).toBe('Choose a project.');
});

test('bundles saved Skills into a Plugin folder inside a project and never overwrites one', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  data.store.put('project', {
    id: 'demo',
    name: 'demo',
    path: data.project,
    stacks: [],
    dependencies: [],
    providers: [],
    documents: [],
    detectedAt: '',
    requirements: '',
  } satisfies Project);
  createCustomSkill(data.store, {
    name: 'commit-style',
    description: 'Use when writing commit messages.',
    body: 'Write one short line.',
    tags: [],
  });
  const runtime = ManagedRuntime.make(
    Installer.layer.pipe(Layer.provide(Catalog.layer(data.store))),
  );
  cleanups.push(() => runtime.dispose());
  const scaffold = () =>
    runtime.runPromise(
      Installer.use((installer) =>
        installer.scaffoldPlugin({
          name: 'Team Kit',
          description: 'Shared',
          skills: ['commit-style'],
          projectId: 'demo',
        }),
      ).pipe(Effect.result),
    );
  const first = await scaffold();
  expect(first._tag).toBe('Success');
  const manifest = JSON.parse(
    await readFile(join(data.project, 'plugins/team-kit/.claude-plugin/plugin.json'), 'utf8'),
  );
  expect(manifest.name).toBe('team-kit');
  expect(
    await readFile(join(data.project, 'plugins/team-kit/skills/commit-style/SKILL.md'), 'utf8'),
  ).toContain('Write one short line.');
  expect((await scaffold())._tag).toBe('Failure');
});

test('Assistant proposals apply only the reviewed revision and back up validated Directive changes', async () => {
  const { Assistant } = await import('../src/services/ai/Assistant');
  const { AiProviders } = await import('../src/services/ai/AiProviders');
  const { Embeddings } = await import('../src/services/ai/Embeddings');
  const { Assets } = await import('../src/services/Assets');
  const { Documents } = await import('../src/services/Documents');
  const { Secrets } = await import('../src/services/Secrets');
  const { sampleRule } = await import('./helpers');
  const data = await fixture();
  cleanups.push(data.cleanup);
  const rule = sampleRule(data.store, 'style-guide');
  const runtime = ManagedRuntime.make(
    Assistant.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(Documents.layer, AiProviders.layer, Installer.layer, Embeddings.layer),
      ),
      Layer.provideMerge(Assets.layer),
      Layer.provideMerge(Layer.merge(Catalog.layer(data.store), Secrets.memory())),
    ),
  );
  cleanups.push(() => runtime.dispose());
  const reviewed = await runtime.runPromise(
    Assistant.use((assistant) => assistant.currentContent('rule:style-guide')),
  );
  await runtime.runPromise(
    Assistant.use((assistant) =>
      assistant.applyEdit('rule:style-guide', 'Short commits.', reviewed.revision),
    ),
  );
  expect(data.store.get<{ content: string }>('rule', rule.id)?.content).toBe('Short commits.');
  expect(data.store.list<{ ruleId: string }>('rule-backup').map((backup) => backup.ruleId)).toEqual(
    [rule.id],
  );
  const current = await runtime.runPromise(
    Assistant.use((assistant) => assistant.currentContent('rule:style-guide')),
  );
  const stale = await runtime.runPromise(
    Assistant.use((assistant) =>
      assistant.applyEdit('rule:style-guide', 'Old change', reviewed.revision),
    ).pipe(Effect.flip),
  );
  expect(stale.message).toMatch(/changed since review/);
  const leaked = await runtime.runPromise(
    Assistant.use((assistant) =>
      assistant.applyEdit(
        'rule:style-guide',
        'token = sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789abcd',
        current.revision,
      ),
    ).pipe(Effect.flip),
  );
  expect(leaked.message).toMatch(/credential/i);
  expect(data.store.list('rule-backup')).toHaveLength(1);
  expect(current).toMatchObject({ content: 'Short commits.', editable: true, scope: rule.scope });
  const skill = createCustomSkill(data.store, {
    name: 'checked-review',
    description: 'Review checks',
    body: 'Review original inputs.',
    tags: [],
  });
  const assets = await runtime.runPromise(
    Assets.use((service) => service.query({ q: 'checked-review' })),
  );
  const target = assets.items.find((asset) => asset.entryId === skill.id)!.id;
  const preview = await runtime.runPromise(
    Assistant.use((service) => service.currentContent(target)),
  );
  data.store.saveEntry({ ...skill, tags: ['new-tag'] });
  const rolled = await runtime.runPromise(
    Assistant.use((service) =>
      service.applyEdit(target, 'New instructions.', preview.revision),
    ).pipe(Effect.flip),
  );
  expect(rolled.message).toMatch(/changed since review/);
  expect(data.store.entries().filter((entry) => entry.name === 'checked-review')).toHaveLength(1);
});

test('long CLI prompts drop the oldest turns but keep the system text and never start like a flag', () => {
  const system = 'SYSTEM RULES: never use tools.';
  const messages = Array.from({ length: 40 }, (_, index) => ({
    role: (index % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
    content: `turn ${index} ${'x'.repeat(5000)}`,
  }));
  const prompt = transcript(messages, system, 60_000);
  expect(prompt.length).toBeLessThanOrEqual(60_000);
  expect(prompt.startsWith(system)).toBe(true);
  expect(prompt).toContain('turn 39');
  expect(prompt).not.toContain('turn 0 ');
  expect(
    transcript([{ role: 'user', content: '--dangerously-skip-permissions' }]).startsWith('-'),
  ).toBe(false);
});
