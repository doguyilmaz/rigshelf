import { expect, test } from 'bun:test';
import type { DocumentLocation, Entry, Installation } from '../src/core/model';
import { buildAssetIndex, libraryOverview } from '../src/services/asset-index';
import { queryAssets } from '../src/services/asset-query';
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
  const packageView = queryAssets(index, { view: 'families', bundled: true });
  const cacheSource = packageView.sources?.find((source) => source.name === 'market/safety');
  expect(cacheSource?.count).toBe(1);
  expect(
    queryAssets(index, { view: 'families', bundled: true, source: cacheSource!.id }).items.map(
      (row) => row.documentId,
    ),
  ).toEqual(['doc-2']);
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
  const grouped = queryAssets(index, { view: 'families', project: 'app' });
  expect(grouped.items).toMatchObject([
    {
      scope: 'project',
      projectIds: ['app'],
      providers: ['codex'],
      installCount: 1,
      entryId: entry.id,
    },
  ]);
  const anywhere = queryAssets(index, { view: 'families' }).items[0]!;
  expect(anywhere.installCount).toBe(2);
  const globalOnly = queryAssets(index, { view: 'members', family: anywhere.id, scope: 'global' });
  expect(globalOnly.items[0]?.places).toEqual([
    { projectId: null, provider: 'claude', path: global.path },
  ]);
});

test('Library counts named families before pagination and retains exact source, snapshot and copy targets', () => {
  const copy = (id: string, sourceId: string): Entry => ({
    id,
    sourceId,
    name: 'shared-guide',
    description: '',
    kind: 'skill',
    tags: [],
    body: '',
    digest: id,
    custom: false,
    findings: [],
    updatedAt: '2026-01-01',
  });
  const revisions = [
    copy('first', 'manual'),
    copy('second', 'manual'),
    {
      ...copy('third', 'repo'),
      name: 'renamed-guide',
      derivedFrom: 'first',
      origins: [{ sourceId: 'mirror' }],
    },
  ];
  const globalFiles = Array.from({ length: 22 }, (_, i) => {
    const path = `/fixture/root-${i}/agents/shared-guide.md`;
    return location({
      id: `copy-${i}`,
      path,
      canonicalPath: path,
      sourcePath: path,
      relativePath: 'agents/shared-guide.md',
      kind: 'agent',
      provider: i % 2 ? 'gemini' : 'claude',
    });
  });
  const input = {
    entries: revisions,
    sources: [],
    projects: [],
    rules: [],
    globalFiles,
    installations: [],
  };
  const index = buildAssetIndex(input);
  const first = queryAssets(index, { view: 'families', limit: 1 });
  expect(first.total).toBe(2);
  expect(libraryOverview(input)).toEqual({ assets: first.total, entries: 3, projects: 0 });
  expect(libraryOverview({ ...input, entries: [] }).assets).toBe(1);
  expect(first.counts.kinds).toEqual({ agent: 1, skill: 1 });
  expect(first.sources?.map(({ id, count }) => [id, count])).toContainEqual(['manual', 1]);
  const agent = queryAssets(index, { view: 'families', kind: 'agent' }).items[0]!;
  expect(agent.installCount).toBe(22);
  expect(agent.documentId).toBeUndefined();
  const query = { view: 'members', family: agent.id, provider: 'gemini', limit: 8 } as const;
  const members = queryAssets(index, query);
  expect(members.total).toBe(11);
  expect(
    new Set(
      [...members.items, ...queryAssets(index, { ...query, offset: 8 }).items].map(
        (row) => row.documentId,
      ),
    ).size,
  ).toBe(11);
  const skill = queryAssets(index, { view: 'families', kind: 'skill' }).items[0]!;
  expect(skill.versionCount).toBe(3);
  expect(skill.entryId).toBeUndefined();
  expect(
    queryAssets(index, { view: 'members', family: skill.id, source: 'manual' })
      .items.map((row) => row.entryId)
      .sort(),
  ).toEqual(['first', 'second']);
  expect(queryAssets(index, { view: 'families', source: 'mirror' }).items[0]?.entryId).toBe(
    'third',
  );
});

test('two saved sources for one GitHub repository share a source group and retain both revisions', () => {
  const sources = [
    'https://github.com/Fixture/tools.git',
    'https://skills.sh/fixture/tools/reviewer',
  ].map((url, index) => ({
    id: `source-${index}`,
    name: `Import ${index}`,
    url,
    type: 'github' as const,
    recipe: '',
    status: 'unchecked' as const,
    notes: '',
  }));
  const entries = sources.map((source, index) => ({
    id: `revision-${index}`,
    name: 'reviewer',
    sourceId: source.id,
    kind: 'skill' as const,
    body: '',
    tags: [],
    findings: [],
    digest: `digest-${index}`,
    updatedAt: '',
    custom: false,
    description: '',
  }));
  const index = buildAssetIndex({
    sources,
    entries,
    globalFiles: [],
    installations: [],
    rules: [],
    projects: [],
  });
  const page = queryAssets(index, { view: 'families' });
  expect(page.sources).toEqual([{ id: 'repo:fixture/tools', name: 'fixture/tools', count: 1 }]);
  expect(
    queryAssets(index, { view: 'families', source: 'repo:fixture/tools', q: 'absent fixture' })
      .sources,
  ).toEqual([{ id: 'repo:fixture/tools', name: 'fixture/tools', count: 0 }]);
  const members = queryAssets(index, {
    view: 'members',
    source: 'repo:fixture/tools',
    family: page.items[0]?.id,
  });
  expect(members.items.map((item) => item.entryId).sort()).toEqual(['revision-0', 'revision-1']);
});

test('Library lists instructions before settings files across kinds and keeps name order inside one kind', () => {
  const file = (id: string, name: string, kind: DocumentLocation['kind']) =>
    location({
      id,
      path: `/tmp/home/.claude/${name}`,
      sourcePath: `/tmp/home/.claude/${name}`,
      canonicalPath: `/tmp/home/.claude/${name}`,
      relativePath: name,
      kind,
    });
  const index = buildAssetIndex({
    entries: [],
    sources: [],
    installations: [],
    rules: [],
    projects: [],
    globalFiles: [
      file('settings', '.mcp.json', 'config'),
      file('later', 'NOTES.md', 'instruction'),
      file('first', 'CLAUDE.md', 'instruction'),
    ],
  });
  const kinds = (query: Parameters<typeof queryAssets>[1]) =>
    queryAssets(index, query).items.map((item) => item.documentId);
  expect(kinds({ view: 'families' })).toEqual(['first', 'later', 'settings']);
  expect(kinds({ view: 'families', kind: 'config' })).toEqual(['settings']);
});
