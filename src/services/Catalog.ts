import { Context, Layer } from 'effect';
import type { Store } from '../core/store';

export class Catalog extends Context.Service<
  Catalog,
  {
    readonly store: Store;
    /** Cheap fingerprint of catalog contents; changes whenever entries, installs or records change. */
    readonly revision: () => string;
  }
>()('rigshelf/services/Catalog') {
  static readonly layer = (store: Store) =>
    Layer.succeed(Catalog, {
      store,
      revision: () => {
        const row = store.db
          .query(
            `SELECT
              (SELECT count(*) || ':' || total(length(data)) FROM entries) AS entries,
              (SELECT count(*) || ':' || total(length(data)) FROM installations) AS installs,
              (SELECT count(*) || ':' || total(length(data)) FROM records WHERE type IN ('project','source','rule','global-ai-inventory','trust')) AS records`,
          )
          .get() as { entries: string; installs: string; records: string };
        return `${row.entries}|${row.installs}|${row.records}`;
      },
    });
}
