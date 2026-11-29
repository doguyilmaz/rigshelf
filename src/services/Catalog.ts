import { Context, Layer } from 'effect';
import type { Store } from '../core/store';

const indexedTypes = ['project', 'source', 'rule', 'global-ai-inventory', 'trust'];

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
      revision: () => store.fingerprint(indexedTypes),
    });
}
