export {
  type AssetKind,
  type AssetPage,
  type AssetScope,
  type AssetSource,
  type AssetSummary,
  assetKinds,
  type InstallState,
} from '../api/schemas';

import type { AssetKind, AssetScope, InstallState } from '../api/schemas';

export interface AssetQuery {
  view?: 'families' | 'members';
  family?: string;
  source?: string;
  kind?: AssetKind | 'all';
  shelf?: string;
  q?: string;
  project?: string;
  provider?: string;
  scope?: AssetScope | 'all';
  state?: InstallState | 'all';
  archived?: boolean;
  bundled?: boolean;
  kitEligible?: boolean;
  offset?: number;
  limit?: number;
}
