export const assetKinds = [
  'skill',
  'mcp',
  'plugin',
  'agent',
  'command',
  'hook',
  'rule',
  'instruction',
  'memory',
  'config',
  'resource',
] as const;
export type AssetKind = (typeof assetKinds)[number];

export type AssetScope = 'library' | 'global' | 'project';
export type InstallState = 'current' | 'update' | 'edited' | 'unknown';

export interface AssetSource {
  id: string;
  name: string;
  url?: string;
  type: string;
}

export interface AssetSummary {
  id: string;
  kind: AssetKind;
  name: string;
  description: string;
  shelves: string[];
  technologies: string[];
  source?: AssetSource;
  scope: AssetScope;
  provider?: string;
  path?: string;
  projectIds: string[];
  installCount: number;
  versionCount: number;
  entryId?: string;
  documentId?: string;
  ruleId?: string;
  custom: boolean;
  archived: boolean;
  flagged: boolean;
  /** A file shipped inside a Plugin package rather than authored on its own. */
  bundled: boolean;
  updatedAt?: string;
  /** Changes only when what is installed changes, not when new upstream revisions are saved. */
  installSignature?: string;
  state?: InstallState;
}

export interface AssetQuery {
  kind?: AssetKind | 'all';
  shelf?: string;
  q?: string;
  project?: string;
  provider?: string;
  scope?: AssetScope | 'all';
  state?: InstallState | 'all';
  archived?: boolean;
  bundled?: boolean;
  offset?: number;
  limit?: number;
}

export interface AssetPage {
  items: AssetSummary[];
  total: number;
  offset: number;
  limit: number;
  counts: {
    kinds: Record<string, number>;
    shelves: Record<string, number>;
  };
}
