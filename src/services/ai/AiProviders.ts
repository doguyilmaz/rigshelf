import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AnthropicClient, AnthropicLanguageModel } from '@effect/ai-anthropic';
import { OpenAiClient, OpenAiLanguageModel } from '@effect/ai-openai-compat';
import { Context, Effect, Layer, Redacted, Schema, Stream } from 'effect';
import { type Response as AiResponse, LanguageModel } from 'effect/ai';
import { FetchHttpClient } from 'effect/http';
import { Catalog } from '../Catalog';
import { type SecretName, Secrets } from '../Secrets';
import { ollamaOrigin, type ProviderDefinition, providerCatalog, type Task } from './catalog';
import {
  type ChatMessage,
  cliEnvironment,
  cliInvocation,
  cliLauncher,
  modelListCommands,
  parseModelList,
  runCli,
} from './cli';

export class AiFailure extends Schema.TaggedError<AiFailure>()('AiFailure', {
  message: Schema.String,
}) {}

export interface ProviderStatus extends ProviderDefinition {
  available: boolean;
  reason?: string;
  /** Started through `aims` so the active AIMS account is used. */
  via?: 'aims';
}

export interface TaskChoice {
  provider: string;
  model: string;
}

export interface AiPreferences {
  id: 'main';
  tasks: Partial<Record<Task, TaskChoice>>;
}

const fail = (message: string) => new AiFailure({ message });
const MAX_MODELS = 500;

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const response = await fetch(url, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function ids(value: unknown, key: string): string[] {
  const list = (value as Record<string, unknown> | undefined)?.[key];
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => (item as Record<string, unknown>)?.id ?? (item as Record<string, unknown>)?.name)
    .filter((id): id is string => typeof id === 'string')
    .map((id) => id.replace(/^models\//, ''))
    .slice(0, MAX_MODELS);
}

export class AiProviders extends Context.Service<
  AiProviders,
  {
    readonly list: () => Effect.Effect<ProviderStatus[]>;
    readonly models: (providerId: string) => Effect.Effect<string[], AiFailure>;
    readonly stream: (input: {
      provider: string;
      model: string;
      system: string;
      messages: ChatMessage[];
    }) => Stream.Stream<string, AiFailure>;
    readonly complete: (input: {
      provider: string;
      model: string;
      system: string;
      messages: ChatMessage[];
    }) => Effect.Effect<string, AiFailure>;
    readonly preferences: () => Effect.Effect<AiPreferences>;
    readonly setPreferences: (tasks: AiPreferences['tasks']) => Effect.Effect<AiPreferences>;
    /** The provider/model a task should use: the saved choice, else the first available CLI. */
    readonly choiceFor: (task: Task) => Effect.Effect<TaskChoice, AiFailure>;
  }
>()('rigshelf/services/ai/AiProviders') {
  static readonly layer = Layer.effect(
    AiProviders,
    Effect.gen(function* () {
      const { store } = yield* Catalog;
      const secrets = yield* Secrets;
      /** Saved Chat Completions profiles from Settings become API providers too. */
      const connections = (): (ProviderDefinition & { keyEnv?: string })[] =>
        store.settings().aiConnections.map((connection) => ({
          id: `connection-${connection.id}`,
          label: connection.name,
          kind: 'api' as const,
          baseUrl: connection.baseUrl.replace(/\/+$/, ''),
          secret: `connection-${connection.id}`,
          keyEnv: connection.apiKeyEnv || undefined,
          suggested: [connection.model],
          note: 'Your API connection (Chat Completions).',
        }));
      const definition = (id: string) =>
        providerCatalog.find((provider) => provider.id === id) ??
        connections().find((provider) => provider.id === id);

      const list = Effect.fn('AiProviders.list')(function* () {
        const result: ProviderStatus[] = [];
        for (const provider of providerCatalog) {
          if (provider.kind === 'cli') {
            const found = provider.command ? Bun.which(provider.command) : null;
            result.push({
              ...provider,
              available: Boolean(found),
              reason: found ? undefined : `${provider.command} is not installed`,
              ...(found && provider.command && cliLauncher(provider.command)[0] === 'aims'
                ? { via: 'aims' }
                : {}),
            });
          } else if (provider.secret) {
            const status = yield* secrets.status(provider.secret as SecretName);
            result.push({
              ...provider,
              available: status !== 'missing',
              reason: status === 'missing' ? 'Add an API key in Settings' : undefined,
            });
          } else {
            const reachable = yield* Effect.promise(() =>
              fetch(`${ollamaOrigin()}/api/version`, {
                redirect: 'error',
                signal: AbortSignal.timeout(500),
              })
                .then((response) => response.ok)
                .catch(() => false),
            );
            result.push({
              ...provider,
              available: reachable,
              reason: reachable ? undefined : 'Ollama is not running',
            });
          }
        }
        for (const connection of connections()) result.push({ ...connection, available: true });
        return result;
      });

      const apiKey = Effect.fnUntraced(function* (
        provider: ProviderDefinition & { keyEnv?: string },
      ) {
        if (provider.keyEnv) return process.env[provider.keyEnv] || undefined;
        if (provider.id.startsWith('connection-'))
          return (yield* secrets.get(provider.secret as SecretName)) || undefined;
        if (!provider.secret) return undefined;
        const key = yield* secrets.get(provider.secret as SecretName);
        if (!key)
          return yield* fail(`${provider.label} needs an API key. Add one in Settings → AI.`);
        return key;
      });

      const workDirectory = Effect.acquireRelease(
        Effect.tryPromise({
          try: async () => {
            const parent = join(store.directory, 'ai-work');
            await mkdir(parent, { recursive: true, mode: 0o700 });
            return mkdtemp(join(parent, 'run-'));
          },
          catch: () => fail('Could not prepare a private folder for the AI run.'),
        }),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
      );

      const languageModel = (
        provider: ProviderDefinition,
        model: string,
        key: string | undefined,
      ) =>
        provider.id === 'anthropic'
          ? AnthropicLanguageModel.layer({ model }).pipe(
              Layer.provide(
                AnthropicClient.layer({ apiKey: key ? Redacted.make(key) : undefined }),
              ),
              Layer.provide(FetchHttpClient.layer),
            )
          : OpenAiLanguageModel.layer({ model }).pipe(
              Layer.provide(
                OpenAiClient.layer({
                  apiKey: key ? Redacted.make(key) : undefined,
                  apiUrl: provider.baseUrl,
                }),
              ),
              Layer.provide(FetchHttpClient.layer),
            );

      const stream = (input: {
        provider: string;
        model: string;
        system: string;
        messages: ChatMessage[];
      }): Stream.Stream<string, AiFailure> => {
        const provider = definition(input.provider);
        if (!provider) return Stream.fail(fail('Choose an AI provider first.'));
        if (provider.kind === 'cli') {
          if (!provider.command || !Bun.which(provider.command))
            return Stream.fail(fail(`${provider.label} is not installed on this machine.`));
          // Closing the stream (Stop, disconnect) aborts at once, even while the CLI is silent.
          const aborter = Effect.acquireRelease(
            Effect.sync(() => new AbortController()),
            (controller) => Effect.sync(() => controller.abort()),
          );
          return Stream.unwrap(
            Effect.map(Effect.all([workDirectory, aborter]), ([cwd, controller]) =>
              Stream.fromAsyncIterable(
                runCli(
                  cliLauncher(provider.command!),
                  cliInvocation(provider.id, input.model, input.messages, input.system),
                  cwd,
                  controller.signal,
                ),
                (error) =>
                  fail(error instanceof Error ? error.message : `${provider.label} failed.`),
              ),
            ),
          );
        }
        if (!input.model) return Stream.fail(fail(`Choose a ${provider.label} model first.`));
        return Stream.unwrap(
          Effect.map(apiKey(provider), (key) =>
            LanguageModel.streamText({
              prompt: [{ role: 'system', content: input.system }, ...input.messages],
            }).pipe(
              Stream.filter((part): part is AiResponse.TextDeltaPart => part.type === 'text-delta'),
              Stream.map((part) => part.delta),
              Stream.provide(languageModel(provider, input.model, key)),
              Stream.mapError((error) =>
                fail(
                  `${provider.label}: ${
                    (error as { message?: string }).message ?? 'the request failed'
                  }`,
                ),
              ),
            ),
          ),
        );
      };

      const preferences = () =>
        ({
          id: 'main',
          tasks: {},
          ...store.get<AiPreferences>('ai-preferences', 'main'),
        }) as AiPreferences;

      return AiProviders.of({
        list,
        models: Effect.fn('AiProviders.models')(function* (providerId: string) {
          const provider = definition(providerId);
          if (!provider) return yield* fail('Unknown provider.');
          if (provider.kind === 'cli') {
            const args = modelListCommands[provider.id];
            if (!args || !provider.command || !Bun.which(provider.command))
              return provider.suggested;
            const output = yield* Effect.tryPromise({
              try: async () => {
                const child = Bun.spawn([...cliLauncher(provider.command!), ...args], {
                  env: cliEnvironment(),
                  stdout: 'pipe',
                  stderr: 'ignore',
                  stdin: 'ignore',
                });
                const timer = setTimeout(() => child.kill(), 15_000);
                const text = await new Response(child.stdout).text();
                clearTimeout(timer);
                return text;
              },
              catch: () => fail(`Could not list ${provider.label} models.`),
            });
            const listed = parseModelList(output);
            return listed.length ? listed : provider.suggested;
          }
          if (provider.id === 'ollama') {
            const tags = yield* Effect.tryPromise({
              try: () => fetchJson(`${ollamaOrigin()}/api/tags`, {}),
              catch: () => fail('Ollama is not running on this machine.'),
            });
            return ids(tags, 'models');
          }
          const key = yield* apiKey(provider);
          const listed = yield* Effect.tryPromise({
            try: () =>
              provider.id === 'anthropic'
                ? fetchJson('https://api.anthropic.com/v1/models?limit=100', {
                    'x-api-key': key ?? '',
                    'anthropic-version': '2023-06-01',
                  })
                : fetchJson(`${provider.baseUrl}/models`, { Authorization: `Bearer ${key}` }),
            catch: () => fail(`${provider.label} did not return a model list. Check the key.`),
          });
          const models = ids(listed, 'data');
          return models.length ? models : provider.suggested;
        }),
        stream,
        complete: (input) =>
          Stream.runFold(
            stream(input),
            () => '',
            (text, delta) => text + delta,
          ),
        preferences: () => Effect.sync(preferences),
        setPreferences: (tasks) =>
          Effect.sync(() => {
            const next: AiPreferences = { id: 'main', tasks: { ...preferences().tasks, ...tasks } };
            store.put('ai-preferences', next);
            return next;
          }),
        choiceFor: Effect.fn('AiProviders.choiceFor')(function* (task: Task) {
          const saved = preferences().tasks[task] ?? preferences().tasks.chat;
          if (saved?.provider) return saved;
          const available = (yield* list()).find((provider) => provider.available);
          if (!available)
            return yield* fail(
              'No AI provider is ready. Install a CLI or add an API key in Settings.',
            );
          return { provider: available.id, model: available.suggested[0] ?? '' };
        }),
      });
    }),
  );
}
