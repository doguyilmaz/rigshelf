import { afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { Project } from '../src/core/model';
import { isAiPath, recentReports, recordReport, reportFromHook } from '../src/services/reports';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test('recognizes AI asset paths and install commands from hook payloads', () => {
  expect(isAiPath('/repo/.claude/skills/x/SKILL.md')).toBe(true);
  expect(isAiPath('/repo/AGENTS.md')).toBe(true);
  expect(isAiPath('/repo/.mcp.json')).toBe(true);
  expect(isAiPath('/repo/src/index.ts')).toBe(false);
  expect(
    reportFromHook({ tool_name: 'Edit', tool_input: { file_path: '/repo/src/a.ts' } }),
  ).toBeUndefined();
  expect(
    reportFromHook({
      tool_name: 'Bash',
      tool_input: { command: 'bunx skills add expo/skills' },
      cwd: '/repo',
    })?.path,
  ).toBe('/repo');
  expect(
    reportFromHook({ tool_name: 'Bash', tool_input: { command: 'ls -la' }, cwd: '/repo' }),
  ).toBeUndefined();
});

test('records a report against the project that contains the path', async () => {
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
  recordReport(data.store, {
    path: join(data.project, '.agents/skills/new/SKILL.md'),
    action: 'added',
    name: 'new',
    note: 'token=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789',
  });
  const [report] = recentReports(data.store);
  expect(report.projectId).toBe('demo');
  expect(report.action).toBe('added');
  expect(report.note).not.toContain('sk-ant-api03');
});

test('coalesces report-triggered rescans to one every five minutes', async () => {
  const { processPendingReports } = await import('../src/services/reports');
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
  recordReport(data.store, {
    path: join(data.project, '.claude/skills/a/SKILL.md'),
    action: 'added',
  });
  expect(await processPendingReports(data.store, 1_000_000)).toBe(1);
  recordReport(data.store, {
    path: join(data.project, '.claude/skills/b/SKILL.md'),
    action: 'added',
  });
  expect(await processPendingReports(data.store, 1_000_000 + 60_000)).toBe(0);
  expect(await processPendingReports(data.store, 1_000_000 + 6 * 60_000)).toBe(1);
});
