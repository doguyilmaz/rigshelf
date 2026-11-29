import { Effect, Layer, ManagedRuntime, Schema } from 'effect';
import type { Store } from '../core/store';
import { Assets } from './Assets';
import { assetKinds } from './asset-model';
import { Catalog } from './Catalog';
import { ChangeFeed } from './ChangeFeed';
import { Documents } from './Documents';
import { shelves } from './shelves';

export class RequestError extends Schema.TaggedError<RequestError>()('RequestError', {
  message: Schema.String,
  status: Schema.Number,
}) {}

const Flag = Schema.Literals(['true', 'false']);
const AssetQueryParams = Schema.Struct({
  kind: Schema.optional(Schema.Literals(['all', ...assetKinds])),
  shelf: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  q: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  project: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  provider: Schema.optional(Schema.String.check(Schema.isMaxLength(40))),
  scope: Schema.optional(Schema.Literals(['all', 'library', 'global', 'project'])),
  state: Schema.optional(Schema.Literals(['all', 'current', 'update', 'edited', 'unknown'])),
  archived: Schema.optional(Flag),
  bundled: Schema.optional(Flag),
  offset: Schema.optional(Schema.NumberFromString),
  limit: Schema.optional(Schema.NumberFromString),
});
const decodeAssetQuery = Schema.decodeUnknownEffect(AssetQueryParams);

const invalid = (message: string) => new RequestError({ message, status: 400 });
const SaveDocument = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(4096)),
  content: Schema.String,
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
const RestoreDocument = Schema.Struct({ backupId: Schema.String.check(Schema.isMaxLength(100)) });
const decodeBody = <S extends Schema.Top>(schema: S, body: unknown) =>
  Schema.decodeUnknownEffect(schema)(body).pipe(Effect.mapError((error) => invalid(error.message)));
const requireId = (params: URLSearchParams) => {
  const id = params.get('id');
  return id && id.length <= 4096
    ? Effect.succeed(id)
    : Effect.fail(invalid('An item id is required.'));
};

export function createServices(store: Store) {
  const layer = Layer.mergeAll(Documents.layer, ChangeFeed.layer).pipe(
    Layer.provideMerge(Assets.layer),
    Layer.provideMerge(Catalog.layer(store)),
  );
  const runtime = ManagedRuntime.make(layer);

  const route = Effect.fn('http.route')(function* (
    method: string,
    path: string,
    params: URLSearchParams,
    body: unknown,
  ) {
    const assets = yield* Assets;
    const documents = yield* Documents;
    const feed = yield* ChangeFeed;
    const documentFailure = Effect.mapError((error: { message: string }) => invalid(error.message));
    if (method === 'GET' && path === 'assets') {
      const query = yield* decodeAssetQuery(Object.fromEntries(params)).pipe(
        Effect.mapError((error) => invalid(error.message)),
      );
      return yield* assets.query({
        ...query,
        archived: query.archived === 'true',
        bundled: query.bundled === 'true',
      });
    }
    if (method === 'GET' && path === 'asset') {
      const id = params.get('id');
      if (!id || id.length > 4096) return yield* invalid('Asset id is required.');
      const asset = yield* assets.get(id);
      if (!asset) return yield* new RequestError({ message: 'Asset not found.', status: 404 });
      return asset;
    }
    if (method === 'GET' && path === 'shelves') return shelves;
    if (method === 'GET' && path === 'inbox') return yield* feed.changes();
    if (method === 'POST' && path === 'inbox/seen') {
      yield* feed.markSeen();
      return { ok: true };
    }
    if (method === 'GET' && path === 'document')
      return yield* documents.read(yield* requireId(params)).pipe(documentFailure);
    if (method === 'POST' && path === 'document') {
      const input = yield* decodeBody(SaveDocument, body);
      return yield* documents.save(input.id, input.content, input.digest).pipe(documentFailure);
    }
    if (method === 'GET' && path === 'document/backups')
      return yield* documents.backups(yield* requireId(params));
    if (method === 'POST' && path === 'document/restore') {
      const input = yield* decodeBody(RestoreDocument, body);
      return yield* documents.restore(input.backupId).pipe(documentFailure);
    }
    return yield* new RequestError({ message: 'Unknown route.', status: 404 });
  });

  return {
    handle: (method: string, path: string, params: URLSearchParams, body?: unknown) =>
      runtime.runPromise(
        route(method, path, params, body).pipe(
          Effect.map((body) => ({ status: 200, body }) as const),
          Effect.catchTag('RequestError', (error) =>
            Effect.succeed({ status: error.status, body: { error: error.message } } as const),
          ),
        ),
      ),
    runtime,
    dispose: () => runtime.dispose(),
  };
}
export type Services = ReturnType<typeof createServices>;
