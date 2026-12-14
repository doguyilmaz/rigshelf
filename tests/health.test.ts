import { afterEach, expect, test } from 'bun:test';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DocumentLocation, Entry, Installation, Project } from '../src/core/model';
import { LARGE_INSTRUCTIONS_BYTES, setupHealth } from '../src/services/health';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const entry = (id: string, digest: string, description = 'Use when testing.') =>
  ({ id, name: id, kind: 'skill', digest, description }) as unknown as Omit<Entry, 'body'>;
const install = (
  path: string,
  entryId: string,
  scope: 'global' | 'project',
  projectId: string | null = null,
  provider = 'claude',
): Installation => ({ path, entryId, scope, projectId, provider, lastSeen: '' });

test('finds redundant, drifting, broken, invalid and oversized setup', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const global = join(data.home, '.claude/skills');
  const local = join(data.project, '.claude/skills');
  const agents = join(data.project, '.agents/skills');
  for (const folder of [global, local, agents]) await mkdir(folder, { recursive: true });
  await mkdir(join(global, 'shared'));
  await symlink(join(data.home, 'gone'), join(local, 'dangling'));
  await mkdir(join(local, 'shared'));
  await writeFile(join(data.project, 'CLAUDE.md'), 'x'.repeat(LARGE_INSTRUCTIONS_BYTES + 1));
  const project = { id: 'app', path: data.project } as Project;
  project.documentLocations = [
    {
      sourcePath: join(data.project, 'CLAUDE.md'),
      canonicalPath: join(data.project, 'CLAUDE.md'),
    } as DocumentLocation,
  ];
  const issues = await setupHealth({
    entries: [
      entry('same', 'a'),
      entry('same-local', 'a'),
      entry('old', 'b'),
      entry('new', 'c'),
      entry('bad', 'd', ''),
    ],
    installations: [
      install(join(global, 'shared'), 'same', 'global'),
      install(join(local, 'shared'), 'same-local', 'project', 'app'),
      install(join(local, 'tool'), 'old', 'project', 'app'),
      install(join(agents, 'tool'), 'new', 'project', 'app', 'codex'),
      install(join(local, 'Bad.Name'), 'bad', 'project', 'app'),
    ],
    projects: [project],
    globalFiles: [],
  });
  const kinds = issues.map((issue) => `${issue.kind}:${issue.name}`).sort();
  expect(kinds).toEqual([
    'broken-link:dangling',
    'drift:tool',
    'invalid-skill:bad',
    'large-instructions:CLAUDE.md',
    'redundant:shared',
  ]);
  expect(issues.find((issue) => issue.kind === 'invalid-skill')?.detail).toContain('folder name');
  expect(issues.find((issue) => issue.kind === 'invalid-skill')?.detail).toContain(
    'no description',
  );
  expect(issues[0]?.level).toBe('warn');
  expect(issues.find((issue) => issue.kind === 'redundant')?.removable).toBe(true);
});
