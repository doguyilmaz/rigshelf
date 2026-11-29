import { OpenAiClient, OpenAiEmbeddingModel } from '@effect/ai-openai-compat';
import { Context, Effect, Layer, Redacted, Schema } from 'effect';
import { EmbeddingModel } from 'effect/ai';
import { FetchHttpClient } from 'effect/http';
import { hash } from '../../core/safety';
import { Assets } from '../Assets';
import { Catalog } from '../Catalog';
import { type SecretName, Secrets } from '../Secrets';
import { providerCatalog } from './catalog';

export class EmbeddingError extends Schema.TaggedError<EmbeddingError>()('EmbeddingError', {
  message: Schema.String,
}) {}

export interface EmbeddingChoice {
  id: 'main';
  provider: string;
  model: string;
}

export interface EmbeddingStatus {
  choice?: EmbeddingChoice;
  indexed: number;
  total: number;
}

/** Providers with an OpenAI-compatible /embeddings endpoint. */
export const embeddingProviders = ['ollama', 'openai', 'gemini', 'openrouter'];
const BATCH = 64;
const fail = (message: string) => new EmbeddingError({ message });

function cosine(left: Float32Array, right: Float32Array): number {
  let dot = 0;
  let a = 0;
  let b = 0;
  for (let index = 0; index < left.length; index++) {
    dot += left[index] * right[index];
    a += left[index] * left[index];
    b += right[index] * right[index];
  }
  return a && b ? dot / Math.sqrt(a * b) : 0;
}

export class Embeddings extends Context.Service<
  Embeddings,
  {
    readonly status: () => Effect.Effect<EmbeddingStatus>;
    readonly choose: (
      provider: string,
      model: string,
    ) => Effect.Effect<EmbeddingStatus, EmbeddingError>;
    /** Embeds assets whose text changed since the last run; returns how many were embedded. */
    readonly build: () => Effect.Effect<number, EmbeddingError>;
    /** Asset ids most similar to the query, best first; empty when no index exists. */
    readonly search: (query: string, limit: number) => Effect.Effect<string[]>;
  }
>()('rigshelf/services/ai/Embeddings') {
  static readonly layer = Layer.effect(
    Embeddings,
    Effect.gen(function* () {
      const { store } = yield* Catalog;
      const assets = yield* Assets;
      const secrets = yield* Secrets;
      store.db.exec(
        'CREATE TABLE IF NOT EXISTS embeddings (asset_id TEXT PRIMARY KEY, model TEXT NOT NULL, text_hash TEXT NOT NULL, vector BLOB NOT NULL)',
      );
      const choice = () => store.get<EmbeddingChoice>('embedding-choice', 'main');
      let cache: { model: string; rows: { id: string; vector: Float32Array }[] } | undefined;

      const model = Effect.fnUntraced(function* (selected: EmbeddingChoice) {
        const provider = providerCatalog.find((item) => item.id === selected.provider);
        if (!provider?.baseUrl || !embeddingProviders.includes(provider.id))
          return yield* fail('Choose Ollama, OpenAI, Gemini or OpenRouter for embeddings.');
        const key = provider.secret ? yield* secrets.get(provider.secret as SecretName) : undefined;
        if (provider.secret && !key)
          return yield* fail(`${provider.label} needs an API key first.`);
        return OpenAiEmbeddingModel.layer({ model: selected.model }).pipe(
          Layer.provide(
            OpenAiClient.layer({
              apiKey: key ? Redacted.make(key) : undefined,
              apiUrl: provider.baseUrl,
            }),
          ),
          Layer.provide(FetchHttpClient.layer),
        );
      });

      const textOf = (summary: {
        name: string;
        description: string;
        kind: string;
        shelves: string[];
      }) =>
        `${summary.kind}: ${summary.name}. ${summary.description}. ${summary.shelves.join(', ')}`.slice(
          0,
          2000,
        );

      const load = (modelName: string) => {
        if (cache?.model === modelName) return cache;
        const rows = (
          store.db
            .query('SELECT asset_id AS id, vector FROM embeddings WHERE model = ?')
            .all(modelName) as { id: string; vector: Uint8Array }[]
        ).map((row) => ({
          id: row.id,
          vector: new Float32Array(
            row.vector.buffer.slice(
              row.vector.byteOffset,
              row.vector.byteOffset + row.vector.byteLength,
            ),
          ),
        }));
        cache = { model: modelName, rows };
        return cache;
      };

      const status = () =>
        Effect.gen(function* () {
          const selected = choice();
          const total = (yield* assets.all()).filter((asset) => !asset.summary.bundled).length;
          const indexed = selected
            ? (
                store.db
                  .query('SELECT count(*) AS count FROM embeddings WHERE model = ?')
                  .get(`${selected.provider}/${selected.model}`) as { count: number }
              ).count
            : 0;
          return { choice: selected, indexed, total };
        });

      return Embeddings.of({
        status,
        choose: Effect.fn('Embeddings.choose')(function* (provider: string, modelName: string) {
          if (!embeddingProviders.includes(provider))
            return yield* fail('That provider has no embeddings endpoint.');
          if (!modelName.trim()) return yield* fail('Choose an embedding model.');
          store.put('embedding-choice', { id: 'main', provider, model: modelName.trim() });
          cache = undefined;
          return yield* status();
        }),
        build: Effect.fn('Embeddings.build')(function* () {
          const selected = choice();
          if (!selected) return yield* fail('Choose an embedding model in Settings first.');
          const key = `${selected.provider}/${selected.model}`;
          const existing = new Map(
            (
              store.db
                .query('SELECT asset_id AS id, text_hash AS hash FROM embeddings WHERE model = ?')
                .all(key) as {
                id: string;
                hash: string;
              }[]
            ).map((row) => [row.id, row.hash]),
          );
          const pending = (yield* assets.all())
            .filter((asset) => !asset.summary.bundled)
            .map((asset) => ({ id: asset.summary.id, text: textOf(asset.summary) }))
            .filter((item) => existing.get(item.id) !== hash(item.text));
          const layer = yield* model(selected);
          const insert = store.db.query(
            'INSERT INTO embeddings(asset_id, model, text_hash, vector) VALUES(?,?,?,?) ON CONFLICT(asset_id) DO UPDATE SET model=excluded.model, text_hash=excluded.text_hash, vector=excluded.vector',
          );
          for (let offset = 0; offset < pending.length; offset += BATCH) {
            const batch = pending.slice(offset, offset + BATCH);
            const response = yield* EmbeddingModel.EmbeddingModel.use((embedder) =>
              embedder.embedMany(batch.map((item) => item.text)),
            ).pipe(
              Effect.provide(layer),
              Effect.mapError((error) =>
                fail(
                  `Embedding failed: ${(error as { message?: string }).message ?? 'request error'}`,
                ),
              ),
            );
            store.db.transaction(() => {
              response.embeddings.forEach((embedding, index) => {
                const item = batch[index];
                insert.run(
                  item.id,
                  key,
                  hash(item.text),
                  new Uint8Array(new Float32Array(embedding.vector).buffer),
                );
              });
            })();
          }
          cache = undefined;
          return pending.length;
        }),
        search: (query, limit) =>
          Effect.gen(function* () {
            const selected = choice();
            if (!selected || !query.trim()) return [];
            const index = load(`${selected.provider}/${selected.model}`);
            if (!index.rows.length) return [];
            const layer = yield* model(selected);
            const response = yield* EmbeddingModel.EmbeddingModel.use((embedder) =>
              embedder.embed(query.slice(0, 2000)),
            ).pipe(Effect.provide(layer));
            const vector = new Float32Array(response.vector);
            return index.rows
              .map((row) => ({ id: row.id, score: cosine(vector, row.vector) }))
              .sort((left, right) => right.score - left.score)
              .slice(0, limit)
              .map((row) => row.id);
          }).pipe(Effect.catch(() => Effect.succeed([] as string[]))),
      });
    }),
  );
}
