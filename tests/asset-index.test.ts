import { expect, test } from 'bun:test';
import type { DocumentLocation, Entry, Installation } from '../src/core/model';
import { buildAssetIndex, queryAssets } from '../src/services/asset-index';
import { shelvesFor } from '../src/services/shelves';

test('platform shelves win over topic shelves, and manual shelf tags override both', () => {
  expect(
    shelvesFor({ platforms: ['ios', 'mobile'], technologies: [], topics: ['design'] }, []),
  ).toEqual(['mobile', 'design']);
  expect(shelvesFor({ platforms: ['general'], technologies: [], topics: ['testing'] }, [])).toEqual(
    ['quality'],
  );
  expect(shelvesFor({ platforms: [], technologies: [], topics: [] }, [])).toEqual(['general']);
  expect(shelvesFor({ platforms: ['web'], technologies: [], topics: [] }, ['shelf:ai'])).toEqual([
    'ai',
  ]);
});

const location = (overrides: Partial<DocumentLocation>): DocumentLocation => ({
  id: 'doc-1',
  path: '/tmp/home/.claude/CLAUDE.md',
  sourcePath: '/tmp/home/.claude/CLAUDE.md',
  canonicalPath: '/tmp/home/.claude/CLAUDE.md',
  root: '/tmp/home/.claude',
  rootIdentity: '1:1',
  relativePath: 'CLAUDE.md',
  provider: 'claude',
  scope: 'global',
  kind: 'instruction',
  readOnly: true,
  ...overrides,
});

test('indexes guidance files once and hides files bundled inside Plugins unless asked', () => {
  const pluginHook = location({
    id: 'doc-2',
    path: '/tmp/home/.claude/plugins/cache/market/safety/1.0.0/hooks/check.py',
    sourcePath: '/tmp/home/.claude/plugins/cache/market/safety/1.0.0/hooks/check.py',
    canonicalPath: '/tmp/home/.claude/plugins/cache/market/safety/1.0.0/hooks/check.py',
    relativePath: 'hooks/check.py',
    provider: 'claude-plugin',
    kind: 'hook',
  });
  const index = buildAssetIndex({
    entries: [],
    sources: [],
    installations: [],
    rules: [],
    projects: [
      {
        id: 'app',
        name: 'app',
        path: '/tmp/app',
        stacks: ['expo'],
        dependencies: [],
        providers: [],
        documents: [],
        detectedAt: '',
        requirements: '',
        documentLocations: [location({})],
      },
    ],
    globalFiles: [location({}), pluginHook],
  });
  expect(index.filter((asset) => asset.summary.kind === 'instruction')).toHaveLength(1);
  expect(queryAssets(index, {}).total).toBe(1);
  const withBundled = queryAssets(index, { bundled: true });
  expect(withBundled.total).toBe(2);
  expect(withBundled.items.find((item) => item.kind === 'hook')?.description).toBe(
    'safety: hooks/check.py',
  );
});

test('Library picks an active snapshot, searches installed paths and matches scope and provider on the same copy', () => {
  const entry: Entry = {
    id: 'active',
    name: 'designer',
    kind: 'skill',
    tags: ['unique-workflow'],
    body: '',
    sourceId: 'local',
    description: '',
    digest: 'abc',
    custom: true,
    findings: [],
    updatedAt: '2026-01-01',
  };
  const global: Installation = {
    entryId: entry.id,
    path: '/fixture/global/skills/designer',
    projectId: null,
    provider: 'claude',
    scope: 'global',
    lastSeen: '',
  };
  const index = buildAssetIndex({
    entries: [entry, { ...entry, id: 'archived', updatedAt: '2026-02-01', archived: true }],
    installations: [
      global,
      {
        ...global,
        path: '/fixture/app/skills/designer',
        projectId: 'app',
        scope: 'project',
        provider: 'codex',
      },
    ],
    sources: [],
    projects: [],
    rules: [],
    globalFiles: [],
  });
  const docsFirst = buildAssetIndex({
    entries: [entry],
    sources: [],
    projects: [],
    rules: [],
    installations: [],
    globalFiles: Array.from({ length: 25 }, (_, i) =>
      location({
        id: `d-${i}`,
        canonicalPath: `/fixture/docs/${i}`,
        relativePath: `aaa-designer-${i}.md`,
      }),
    ),
  });
  expect(queryAssets(docsFirst, { q: 'designer', limit: 1 }).items[0]?.documentId).toBeDefined();
  const firstEligible = queryAssets(docsFirst, { q: 'designer', kitEligible: true, limit: 1 });
  expect(firstEligible.total).toBe(1);
  expect(firstEligible.items[0]?.entryId).toBe(entry.id);
  expect(
    queryAssets(index, {
      q: 'unique-workflow /app/skills',
      scope: 'project',
      project: 'app',
      provider: 'codex',
    }).items[0]?.entryId,
  ).toBe('active');
  expect(queryAssets(index, { scope: 'global', project: 'app' }).total).toBe(0);
  expect(queryAssets(index, { scope: 'project', provider: 'claude' }).total).toBe(0);
});
