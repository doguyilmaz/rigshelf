import { afterEach, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { userAiRoots } from '../src/core/ai-config-roots';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test('finds T3 Code provider homes as Codex, Gemini and Antigravity roots', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const base = join(data.home, '.t3/userdata/providers');
  await mkdir(join(base, 'codex/codex_one/shadow/skills'), { recursive: true });
  await mkdir(join(base, 'antigravity/profile/antigravity-cli'), { recursive: true });
  await mkdir(join(base, 'antigravity/profile/config'), { recursive: true });
  const roots = await userAiRoots(data.home, [], {});
  const t3 = roots
    .filter((root) => root.origin === 't3')
    .map((root) => [root.provider, root.path.slice(base.length)]);
  expect(t3).toEqual([
    ['codex', '/codex/codex_one/shadow'],
    ['gemini', '/antigravity/profile'],
    ['antigravity', '/antigravity/profile/antigravity-cli'],
    ['antigravity', '/antigravity/profile/config'],
  ]);
});
