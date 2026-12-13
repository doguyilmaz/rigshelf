import { afterEach, expect, test } from 'bun:test';
import { Layer, ManagedRuntime } from 'effect';
import { Assets } from '../src/services/Assets';
import { Embeddings } from '../src/services/ai/Embeddings';
import { Catalog } from '../src/services/Catalog';
import { Secrets } from '../src/services/Secrets';
import { fixture, sampleSkill } from './helpers';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Two-dimensional toy vectors: motion-related text points one way, everything else the other. */
const vectorFor = (text: string) => (/animat|motion|spring/i.test(text) ? [1, 0.1] : [0.1, 1]);

test('embeds library items once and ranks them by meaning for a query', async () => {
  let requests = 0;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as { input: string | string[] };
      requests++;
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      return Response.json({
        object: 'list',
        model: 'toy',
        data: inputs.map((input, index) => ({
          object: 'embedding',
          index,
          embedding: vectorFor(input),
        })),
        usage: { prompt_tokens: 1, total_tokens: 1 },
      });
    },
  });
  cleanups.push(() => server.stop(true));
  const previous = process.env.OLLAMA_HOST;
  process.env.OLLAMA_HOST = `http://127.0.0.1:${server.port}`;
  cleanups.push(() => {
    if (previous === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = previous;
  });
  const data = await fixture();
  cleanups.push(data.cleanup);
  sampleSkill(data.store, 'spring-animations');
  sampleSkill(data.store, 'database-migrations');
  const runtime = ManagedRuntime.make(
    Embeddings.layer.pipe(
      Layer.provideMerge(Assets.layer),
      Layer.provideMerge(Layer.merge(Catalog.layer(data.store), Secrets.memory())),
    ),
  );
  cleanups.push(() => runtime.dispose());
  await runtime.runPromise(Embeddings.use((service) => service.choose('ollama', 'toy')));
  const embedded = await runtime.runPromise(Embeddings.use((service) => service.build()));
  expect(embedded).toBeGreaterThanOrEqual(2);
  expect(await runtime.runPromise(Embeddings.use((service) => service.build()))).toBe(0);
  const [best] = await runtime.runPromise(
    Embeddings.use((service) => service.search('make the drawer motion feel natural', 1)),
  );
  const assets = await runtime.runPromise(Assets.use((service) => service.get(best)));
  expect(assets?.name).toBe('spring-animations');
  expect(requests).toBeGreaterThanOrEqual(2);
});
