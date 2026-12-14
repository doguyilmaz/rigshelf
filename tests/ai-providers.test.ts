import { afterEach, expect, test } from 'bun:test';
import { Effect, Layer, ManagedRuntime, Stream } from 'effect';
import { AiProviders } from '../src/services/ai/AiProviders';
import { Catalog } from '../src/services/Catalog';
import { Secrets } from '../src/services/Secrets';
import { fixture } from './helpers';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

test('streams text from an OpenAI-compatible API provider', async () => {
  const seen: unknown[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as {
        stream?: boolean;
        messages: unknown[];
        model: string;
      };
      seen.push(body);
      const chunk = (content: string, finish: string | null = null) =>
        `data: ${JSON.stringify({
          id: 'c1',
          object: 'chat.completion.chunk',
          created: 1,
          model: body.model,
          choices: [
            {
              index: 0,
              delta: content ? { role: 'assistant', content } : {},
              finish_reason: finish,
            },
          ],
        })}\n\n`;
      if (body.stream)
        return new Response(
          `${chunk('Hello ')}${chunk('from the fake model')}${chunk('', 'stop')}data: [DONE]\n\n`,
          {
            headers: { 'content-type': 'text/event-stream' },
          },
        );
      return Response.json({
        id: 'c1',
        object: 'chat.completion',
        created: 1,
        model: body.model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Hello from the fake model' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    },
  });
  cleanups.push(() => server.stop(true));
  const previous = process.env.OLLAMA_HOST;
  process.env.OLLAMA_HOST = `127.0.0.1:${server.port}`;
  cleanups.push(() => {
    if (previous === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = previous;
  });
  const data = await fixture();
  cleanups.push(data.cleanup);
  const runtime = ManagedRuntime.make(
    AiProviders.layer.pipe(Layer.provide(Layer.merge(Catalog.layer(data.store), Secrets.memory()))),
  );
  cleanups.push(() => runtime.dispose());
  const text = await runtime.runPromise(
    Stream.runFold(
      AiProviders.use((ai) =>
        Effect.succeed(
          ai.stream({
            provider: 'ollama',
            model: 'toy',
            system: 'Be brief.',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        ),
      ).pipe(Stream.unwrap),
      () => '',
      (all, delta) => all + delta,
    ),
  );
  expect(text).toBe('Hello from the fake model');
  expect(JSON.stringify(seen[0])).toContain('Be brief.');
});

test('a task saved without a provider follows the chat choice', async () => {
  const data = await fixture();
  cleanups.push(data.cleanup);
  const runtime = ManagedRuntime.make(
    AiProviders.layer.pipe(Layer.provide(Layer.merge(Catalog.layer(data.store), Secrets.memory()))),
  );
  cleanups.push(() => runtime.dispose());
  const choice = await runtime.runPromise(
    AiProviders.use((ai) =>
      ai
        .setPreferences({
          chat: { provider: 'ollama', model: 'toy' },
          fix: { provider: '', model: '' },
        })
        .pipe(Effect.andThen(ai.choiceFor('fix'))),
    ),
  );
  expect(choice).toEqual({ provider: 'ollama', model: 'toy' });
});
