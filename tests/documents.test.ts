import { afterEach, expect, test } from 'bun:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect, Layer, ManagedRuntime } from 'effect';
import type { Project } from '../src/core/model';
import { scan } from '../src/core/scanner';
import { Assets } from '../src/services/Assets';
import { Catalog } from '../src/services/Catalog';
import { Documents } from '../src/services/Documents';
import { fixture } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test('edits a scanned file with a backup, restores it, and copies an agent into another project', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  await mkdir(join(data.project, '.git'));
  await writeFile(join(data.project, 'package.json'), JSON.stringify({ name: 'source-app' }));
  await mkdir(join(data.project, '.claude/agents'), { recursive: true });
  const agentPath = join(data.project, '.claude/agents/reviewer.md');
  await writeFile(agentPath, '---\nname: reviewer\n---\nReview carefully.\n');
  await scan(data.store, { roots: [data.project], globals: false, home: data.home });
  const target = join(data.root, 'other');
  await mkdir(target);
  data.store.put('project', {
    id: 'other',
    name: 'other',
    path: target,
    stacks: [],
    dependencies: [],
    providers: [],
    documents: [],
    detectedAt: '',
    requirements: '',
  } satisfies Project);
  const runtime = ManagedRuntime.make(
    Documents.layer.pipe(
      Layer.provideMerge(Assets.layer),
      Layer.provideMerge(Catalog.layer(data.store)),
    ),
  );
  cleanups.push(() => runtime.dispose());
  const page = await runtime.runPromise(Assets.use((assets) => assets.query({ kind: 'agent' })));
  const agent = page.items.find((item) => item.name === 'reviewer');
  expect(agent).toBeTruthy();
  const id = agent!.id;
  const opened = await runtime.runPromise(Documents.use((documents) => documents.read(id)));
  await runtime.runPromise(
    Documents.use((documents) =>
      documents.save(id, 'Review even more carefully.\n', opened.digest),
    ),
  );
  expect(await readFile(agentPath, 'utf8')).toBe('Review even more carefully.\n');
  const stale = await runtime.runPromise(
    Documents.use((documents) => documents.save(id, 'x', opened.digest)).pipe(Effect.flip),
  );
  expect(stale.message).toContain('changed since you opened it');
  const [backup] = await runtime.runPromise(Documents.use((documents) => documents.backups(id)));
  await runtime.runPromise(Documents.use((documents) => documents.restore(backup.id)));
  expect(await readFile(agentPath, 'utf8')).toContain('Review carefully.');
  const copied = await runtime.runPromise(
    Documents.use((documents) => documents.copyToProject(id, 'other', false)),
  );
  expect(copied.path).toBe(join(target, '.claude/agents/reviewer.md'));
  await writeFile(copied.path, 'different');
  const refused = await runtime.runPromise(
    Documents.use((documents) => documents.copyToProject(id, 'other', false)).pipe(Effect.flip),
  );
  expect(refused.message).toContain('already exists');
});
