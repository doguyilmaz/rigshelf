import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Plus, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Fragment, lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import type { AssetKind, AssetSummary } from '../../src/services/asset-model';
import { CatalogPage, type ShellProps } from '../app/CatalogPage';
import { call } from '../app/client';
import { attachForAssistant } from '../assistant/attach';
import { ClientMark } from '../ClientMark';
import { CurrentProjectBanner } from '../CurrentProjectBanner';
import { clientLabel } from '../client-label';
import { Button, Modal, SearchBox, Spinner } from '../components';
import { countText } from '../format';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import { Select } from '../Select';
import { AssetActionDialogs, useAssetActions } from './AssetActionDialogs';
import { AssetCopies } from './AssetCopies';
import { AssetRow, kindLabels, kitTarget } from './AssetRow';
import { UpdatesPanel } from './UpdatesPanel';

const EntryDetail = lazy(() =>
  import('./EntryDetail').then((module) => ({ default: module.EntryDetail })),
);
const AddFromLink = lazy(() =>
  import('./AddFromLink').then((module) => ({ default: module.AddFromLink })),
);
const AddToLibrary = lazy(() =>
  import('./Library').then((module) => ({ default: module.AddToLibrary })),
);
const DocumentPanel = lazy(() =>
  import('./DocumentPanel').then((module) => ({ default: module.DocumentPanel })),
);
const RuleEditor = lazy(() =>
  import('./Directives').then((module) => ({ default: module.RuleEditor })),
);

interface Filters {
  kind: AssetKind | 'all';
  shelf: string;
  scope: 'all' | 'library' | 'global' | 'project';
  project: string;
  client: string;
  q: string;
  bundled: boolean;
  browse: 'categories' | 'sources';
  source: string;
}
const STORAGE_KEY = 'rigshelf-library-filters';
const initialFilters: Filters = {
  kind: 'all',
  shelf: 'all',
  scope: 'all',
  project: '',
  client: '',
  q: '',
  bundled: false,
  browse: 'categories',
  source: '',
};
const PAGE = 60;

function storedFilters(): Filters {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return {
      kind: kindOrder.includes(raw.kind) ? raw.kind : 'all',
      scope: ['global', 'project', 'library'].includes(raw.scope) ? raw.scope : 'all',
      shelf: typeof raw.shelf === 'string' && raw.shelf ? raw.shelf : 'all',
      q: typeof raw.q === 'string' ? raw.q : '',
      project: typeof raw.project === 'string' ? raw.project : '',
      client: typeof raw.client === 'string' ? raw.client : '',
      browse: raw.browse === 'sources' ? 'sources' : 'categories',
      source: raw.browse === 'sources' && typeof raw.source === 'string' ? raw.source : '',
      bundled: raw.bundled === true,
    };
  } catch {
    return initialFilters;
  }
}

const kindOrder: AssetKind[] = [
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
];

export function AssetLibrary(
  props: ShellProps & {
    initialProject?: string;
    initialQuery?: string;
    initialAsset?: AssetSummary;
  },
): ReactNode {
  const { state, refresh, notify, currentProject, addToKit } = props;
  const [filters, setFilters] = useState<Filters>(() => {
    const saved = storedFilters();
    if (props.initialQuery)
      return { ...initialFilters, browse: saved.browse, q: props.initialQuery };
    return props.initialProject
      ? { ...initialFilters, browse: saved.browse, project: props.initialProject }
      : saved;
  });
  const [sourceSearch, setSourceSearch] = useState('');
  const [query, setQuery] = useState(filters.q);
  const [showFilters, setShowFilters] = useState(false);
  const [family, setFamily] = useState(
    props.initialAsset?.familyId ? props.initialAsset : undefined,
  );
  const DetailPresence = family ? Fragment : ModalPresence;
  const [open, setOpen] = useState(props.initialAsset?.familyId ? undefined : props.initialAsset);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const actions = useAssetActions();
  const { installing, kitting } = actions;
  const ask = (asset: AssetSummary) => {
    attachForAssistant(asset.id);
    props.navigate('assistant');
  };
  useEffect(() => {
    const timer = setTimeout(() => setFilters((value) => ({ ...value, q: query })), 160);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(filters));
    } catch {}
  }, [filters]);
  const filtered = Boolean(
    query ||
      filters.bundled ||
      filters.source ||
      filters.project ||
      filters.client ||
      filters.scope !== 'all' ||
      filters.shelf !== 'all' ||
      filters.kind !== 'all',
  );
  const clearFilters = () => {
    setQuery('');
    setSourceSearch('');
    setFilters({ ...initialFilters, browse: filters.browse });
  };
  const update = (patch: Partial<Filters>) => setFilters((value) => ({ ...value, ...patch }));
  const shelvesQuery = useQuery({
    queryKey: ['shelves'],
    queryFn: () => call('GET /api/v2/shelves'),
    staleTime: Infinity,
  });
  const criteria = {
    kind: filters.kind,
    shelf: filters.shelf,
    scope: filters.scope,
    project: filters.project || undefined,
    provider: filters.client || undefined,
    q: filters.q,
    bundled: filters.bundled ? ('true' as const) : ('false' as const),
    source: filters.source || undefined,
  };
  const assets = useInfiniteQuery({
    queryKey: ['assets', filters],
    queryFn: ({ pageParam, signal }) =>
      call(
        'GET /api/v2/assets',
        { ...criteria, view: 'families', offset: pageParam, limit: PAGE },
        { signal },
      ),
    initialPageParam: 0,
    getNextPageParam: (last) =>
      last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined,
    placeholderData: keepPreviousData,
  });
  const first = assets.data?.pages[0];
  const items = assets.data?.pages.flatMap((page) => page.items) ?? [];
  const sources = first?.sources ?? [];
  const clients = [
    ...new Set([...(first?.clients ?? []), ...(filters.client ? [filters.client] : [])]),
  ]
    .map((id) => ({ value: id, label: clientLabel(id), icon: <ClientMark id={id} size={16} /> }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const showClients = clients.length > 1 || Boolean(filters.client);
  const activeFilters = [filters.scope !== 'all', filters.project, filters.client].filter(
    Boolean,
  ).length;
  const visibleSources = sources.filter(
    (source) =>
      source.id === filters.source ||
      source.name.toLocaleLowerCase().includes(sourceSearch.trim().toLocaleLowerCase()),
  );
  const shelfList = shelvesQuery.data ?? [];
  const allCount = Object.values(first?.counts.kinds ?? {}).reduce((sum, value) => sum + value, 0);
  const scan = async () => {
    try {
      await call('POST /api/v2/scan');
      notify(t('Scanning your projects and agent folders…'));
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : t('Scan failed'), true);
    }
  };
  return (
    <div className="rs-page rs-library">
      <header className="rs-page-head">
        <div>
          <h1>{t('Library')}</h1>
          <p>{t('Everything your AI agents can use, found on this machine or added by you.')}</p>
        </div>
        <div className="rs-head-actions">
          <Button
            variant="ghost"
            onClick={() => void scan()}
            disabled={state.scan.state === 'running'}
          >
            <RefreshCw size={15} /> {t('Scan')}
          </Button>
          <Button onClick={() => setLinking(true)}>
            <Plus size={15} /> {t('Add')}
          </Button>
        </div>
      </header>
      <CurrentProjectBanner {...props} />
      <div className="rs-library-layout">
        <aside className="rs-library-browse">
          <div className="rs-browse-switch">
            <button
              type="button"
              aria-pressed={filters.browse === 'categories'}
              onClick={() => {
                setSourceSearch('');
                update({ browse: 'categories', source: '' });
              }}
            >
              {t('Categories')}
            </button>
            <button
              type="button"
              aria-pressed={filters.browse === 'sources'}
              onClick={() => update({ browse: 'sources', shelf: 'all' })}
            >
              {t('Sources')}
            </button>
          </div>
          {filters.browse === 'categories' ? (
            <nav className="rs-shelves" aria-label={t('Categories')}>
              <button
                type="button"
                aria-pressed={filters.shelf === 'all'}
                onClick={() => update({ shelf: 'all' })}
              >
                <span>{t('Everything')}</span>
              </button>
              {shelfList.map((shelf) => (
                <button
                  type="button"
                  key={shelf.id}
                  aria-pressed={filters.shelf === shelf.id}
                  data-shelf={shelf.id}
                  onClick={() => update({ shelf: shelf.id })}
                >
                  <span>{t(shelf.label)}</span>
                  <small>{first?.counts.shelves[shelf.id] ?? 0}</small>
                </button>
              ))}
            </nav>
          ) : (
            <div>
              {(sources.length > 8 || sourceSearch) && (
                <SearchBox
                  label={t('Find a source')}
                  placeholder={t('Find a source')}
                  value={sourceSearch}
                  onChange={setSourceSearch}
                />
              )}
              <nav className="rs-shelves" aria-label={t('Sources')}>
                <button
                  type="button"
                  aria-pressed={!filters.source}
                  onClick={() => update({ source: '' })}
                >
                  {t('All sources')}
                </button>
                {filters.source && !sources.some((source) => source.id === filters.source) && (
                  <button type="button" aria-pressed="true" disabled>
                    <span>{t('Unavailable source')}</span>
                    <small>0</small>
                  </button>
                )}
                {visibleSources.map((source) => (
                  <button
                    key={source.id}
                    type="button"
                    aria-pressed={source.id === filters.source}
                    onClick={() => update({ source: source.id })}
                  >
                    <span>{source.id.startsWith('inventory:') ? t(source.name) : source.name}</span>
                    <small>{source.count}</small>
                  </button>
                ))}
              </nav>
              {sourceSearch && !visibleSources.length && (
                <p className="rs-muted">{t('No matching sources.')}</p>
              )}
            </div>
          )}
        </aside>
        <section className="rs-library-main">
          <div className="rs-toolbar" data-clients={showClients}>
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('Search names, descriptions, sources or paths…')}
            />
            <button
              type="button"
              className="rs-filter-toggle"
              aria-expanded={showFilters}
              aria-controls="rs-library-filters"
              onClick={() => setShowFilters(!showFilters)}
            >
              <SlidersHorizontal size={15} aria-hidden />
              {t('Filters')}
              {activeFilters > 0 && <small>{activeFilters}</small>}
            </button>
            <div id="rs-library-filters" className="rs-toolbar-filters" data-open={showFilters}>
              <Select
                label={t('Where')}
                value={filters.scope}
                onValueChange={(value) => update({ scope: value as Filters['scope'] })}
                options={[
                  { value: 'all', label: t('Anywhere') },
                  { value: 'library', label: t('Not installed') },
                  { value: 'global', label: t('Installed globally') },
                  { value: 'project', label: t('Installed in projects') },
                ]}
              />
              <Select
                label={t('Project')}
                value={filters.project || 'all'}
                onValueChange={(value) => update({ project: value === 'all' ? '' : value })}
                options={[
                  { value: 'all', label: t('All projects') },
                  ...state.projects
                    .map((project) => ({ value: project.id, label: project.name }))
                    .sort((left, right) => left.label.localeCompare(right.label)),
                ]}
              />
              {showClients && (
                <Select
                  label={t('Used by')}
                  value={filters.client || 'all'}
                  onValueChange={(value) => update({ client: value === 'all' ? '' : value })}
                  options={[{ value: 'all', label: t('Used by any agent') }, ...clients]}
                />
              )}
            </div>
          </div>
          <div className="rs-kinds" role="tablist" aria-label={t('Type')}>
            <button
              type="button"
              role="tab"
              aria-selected={filters.kind === 'all'}
              onClick={() => update({ kind: 'all' })}
            >
              {t('All')} <small>{allCount}</small>
            </button>
            {kindOrder
              .filter((kind) => first?.counts.kinds[kind] || filters.kind === kind)
              .map((kind) => (
                <button
                  type="button"
                  role="tab"
                  key={kind}
                  aria-selected={filters.kind === kind}
                  onClick={() => update({ kind })}
                >
                  {t(kindLabels[kind])} <small>{first?.counts.kinds[kind] ?? 0}</small>
                </button>
              ))}
          </div>
          {filters.project && (
            <UpdatesPanel
              projects={state.projects}
              notify={notify}
              projectId={filters.project}
              client={filters.client || undefined}
            />
          )}
          {assets.isSuccess && (
            <div className="rs-result-bar">
              <p className="rs-result-count" role="status">
                {countText(first?.total ?? 0, 'item')}
              </p>
              <label className="rs-check">
                <input
                  type="checkbox"
                  checked={filters.bundled}
                  onChange={(event) => update({ bundled: event.target.checked })}
                />
                {t('Include files inside Plugins')}
              </label>
              {filtered && (
                <Button variant="ghost" onClick={clearFilters}>
                  {t('Clear filters')}
                </Button>
              )}
            </div>
          )}
          {assets.isPending ? (
            <Spinner text={t('Loading your library…')} />
          ) : assets.isError ? (
            <div className="rs-empty" role="alert">
              <p>{assets.error.message}</p>
              <Button variant="secondary" onClick={() => void assets.refetch()}>
                {t('Try again')}
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="rs-empty">
              <p>
                {filtered
                  ? t('Nothing matches these filters.')
                  : t('Your library is empty. Scan your projects or add something from a link.')}
              </p>
            </div>
          ) : (
            <>
              <ul
                className="rs-asset-list"
                inert={assets.isPlaceholderData || query !== filters.q}
                aria-busy={assets.isPlaceholderData || query !== filters.q}
              >
                {items.map((asset) => (
                  <AssetRow
                    key={asset.id}
                    asset={asset}
                    showKind={filters.kind === 'all'}
                    projects={state.projects}
                    onOpen={() => (asset.familyId ? setFamily(asset) : setOpen(asset))}
                    onInstall={asset.familyId ? undefined : () => actions.install(asset)}
                    onAsk={asset.familyId ? undefined : () => ask(asset)}
                    onAddToKit={() => actions.addToKit(asset)}
                    project={kitTarget(asset, currentProject, addToKit)}
                  />
                ))}
              </ul>
              {assets.hasNextPage && (
                <Button
                  variant="secondary"
                  className="rs-more"
                  disabled={assets.isFetchingNextPage}
                  onClick={() => void assets.fetchNextPage()}
                >
                  {assets.isFetchingNextPage ? t('Loading…') : t('Show more')}
                </Button>
              )}
            </>
          )}
        </section>
      </div>
      {family && !open && !installing && !kitting && (
        <AssetCopies
          family={family}
          criteria={criteria}
          projects={state.projects}
          onClose={() => setFamily(undefined)}
          onOpen={setOpen}
          onInstall={actions.install}
          onAddToKit={actions.addToKit}
          onAsk={ask}
          projectFor={(asset) => kitTarget(asset, currentProject, addToKit)}
        />
      )}
      <DetailPresence>
        {open?.entryId && (
          <Suspense fallback={null}>
            <CatalogPage shell={props}>
              {(full) => (
                <EntryDetail
                  {...full}
                  id={open.entryId!}
                  onClose={() => setOpen(undefined)}
                  onInstall={(entryId) => {
                    actions.install({ ...open, entryId });
                    setOpen(undefined);
                  }}
                  onAddToKit={(entryId) => {
                    actions.addToKit({ ...open, entryId });
                    setOpen(undefined);
                  }}
                />
              )}
            </CatalogPage>
          </Suspense>
        )}
      </DetailPresence>
      <DetailPresence>
        {open?.documentId && (
          <Suspense fallback={null}>
            <DocumentPanel
              asset={open}
              onClose={() => setOpen(undefined)}
              notify={notify}
              onAsk={() => ask(open)}
            />
          </Suspense>
        )}
      </DetailPresence>
      <DetailPresence>
        {open?.ruleId &&
          (() => {
            const rule = state.rules.find((item) => item.id === open.ruleId);
            return rule ? (
              <Modal title={rule.name} wide onClose={() => setOpen(undefined)}>
                <Suspense fallback={<Spinner />}>
                  <RuleEditor {...props} rule={rule} onRemove={() => setOpen(undefined)} />
                </Suspense>
              </Modal>
            ) : null;
          })()}
      </DetailPresence>
      <AssetActionDialogs
        actions={actions}
        projects={state.projects}
        defaultProviders={state.settings.defaultProviders}
        notify={notify}
        Presence={DetailPresence}
      />
      <ModalPresence>
        {linking && (
          <Suspense fallback={null}>
            <AddFromLink
              notify={notify}
              onClose={() => setLinking(false)}
              onMoreOptions={() => {
                setLinking(false);
                setAdding(true);
              }}
            />
          </Suspense>
        )}
      </ModalPresence>
      <ModalPresence>
        {adding && (
          <Suspense fallback={null}>
            <CatalogPage shell={props}>
              {(full) => (
                <AddToLibrary
                  {...full}
                  onClose={() => setAdding(false)}
                  onSourceAdded={() => {
                    setAdding(false);
                    props.navigate('sources');
                  }}
                  onEntryAdded={() => setAdding(false)}
                />
              )}
            </CatalogPage>
          </Suspense>
        )}
      </ModalPresence>
    </div>
  );
}
