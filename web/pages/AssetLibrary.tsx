import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Plus, RefreshCw } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import type { AssetKind, AssetPage, AssetSummary } from '../../src/services/asset-model';
import type { Shelf } from '../../src/services/shelves';
import { api } from '../api';
import { v2 } from '../app/client';
import { attachForAssistant } from '../assistant/attach';
import { Button, Modal, SearchBox, Spinner } from '../components';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import type { PageProps } from '../main';
import { Select } from '../Select';
import { AddToKitDialog } from './AddToKitDialog';
import { AssetRow, kindLabels } from './AssetRow';
import { CopyToProjectDialog, InstallDialog } from './InstallDialog';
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
  q: string;
  bundled: boolean;
}
const STORAGE_KEY = 'rigshelf-library-filters';
const initialFilters: Filters = {
  kind: 'all',
  shelf: 'all',
  scope: 'all',
  project: '',
  q: '',
  bundled: false,
};
const PAGE = 60;

function storedFilters(): Filters {
  try {
    return { ...initialFilters, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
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

export function AssetLibrary(props: PageProps): ReactNode {
  const { state, refresh, notify } = props;
  const [filters, setFilters] = useState<Filters>(storedFilters);
  const [query, setQuery] = useState(filters.q);
  const [open, setOpen] = useState<AssetSummary>();
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [installing, setInstalling] = useState<AssetSummary>();
  const [kitting, setKitting] = useState<AssetSummary>();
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
  const update = (patch: Partial<Filters>) => setFilters((value) => ({ ...value, ...patch }));
  const shelvesQuery = useQuery({
    queryKey: ['shelves'],
    queryFn: () => v2<Shelf[]>('shelves'),
    staleTime: Infinity,
  });
  const assets = useInfiniteQuery({
    queryKey: ['assets', filters],
    queryFn: ({ pageParam, signal }) =>
      v2<AssetPage>(
        'assets',
        {
          kind: filters.kind,
          shelf: filters.shelf,
          scope: filters.scope,
          project: filters.project || undefined,
          q: filters.q,
          bundled: filters.bundled,
          offset: pageParam,
          limit: PAGE,
        },
        { signal },
      ),
    initialPageParam: 0,
    getNextPageParam: (last) =>
      last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined,
    placeholderData: keepPreviousData,
  });
  const first = assets.data?.pages[0];
  const items = assets.data?.pages.flatMap((page) => page.items) ?? [];
  const shelfList = shelvesQuery.data ?? [];
  const allCount = Object.values(first?.counts.kinds ?? {}).reduce((sum, value) => sum + value, 0);
  const scan = async () => {
    try {
      await api('scan', 'POST', {});
      notify('Scanning your projects and agent folders…');
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Scan failed', true);
    }
  };
  return (
    <div className="rs-page rs-library">
      <header className="rs-page-head">
        <div>
          <h1>{t('Library')}</h1>
          <p>{t('Everything your agents use, grouped by what it is for.')}</p>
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
      <div className="rs-library-layout">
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
        <section className="rs-library-main">
          <div className="rs-toolbar">
            <SearchBox
              value={query}
              onChange={setQuery}
              placeholder={t('Search names, descriptions, sources or paths…')}
            />
            <Select
              label={t('Where')}
              value={filters.scope}
              onValueChange={(value) => update({ scope: value as Filters['scope'] })}
              options={[
                { value: 'all', label: t('Anywhere') },
                { value: 'library', label: t('Only in Library') },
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
            <UpdatesPanel projects={state.projects} notify={notify} projectId={filters.project} />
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
                {filters.q || filters.kind !== 'all' || filters.shelf !== 'all'
                  ? t('Nothing matches these filters.')
                  : t('Your library is empty. Scan your projects or add something from a link.')}
              </p>
              <Button variant="secondary" onClick={() => setFilters({ ...initialFilters })}>
                {t('Clear filters')}
              </Button>
            </div>
          ) : (
            <>
              <div className="rs-result-bar">
                <p className="rs-result-count">
                  {t('{{count}} items', { count: first?.total ?? 0 })}
                </p>
                <label className="rs-check">
                  <input
                    type="checkbox"
                    checked={filters.bundled}
                    onChange={(event) => update({ bundled: event.target.checked })}
                  />
                  {t('Include files inside Plugins')}
                </label>
              </div>
              <ul className="rs-asset-list">
                {items.map((asset) => (
                  <AssetRow
                    key={asset.id}
                    asset={asset}
                    projects={state.projects}
                    onOpen={() => setOpen(asset)}
                    onInstall={() => setInstalling(asset)}
                    onAsk={() => ask(asset)}
                    onAddToKit={() => setKitting(asset)}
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
      <ModalPresence>
        {open?.entryId && (
          <Suspense fallback={null}>
            <EntryDetail {...props} id={open.entryId} onClose={() => setOpen(undefined)} />
          </Suspense>
        )}
      </ModalPresence>
      <ModalPresence>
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
      </ModalPresence>
      <ModalPresence>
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
      </ModalPresence>
      <ModalPresence>
        {kitting && (
          <AddToKitDialog asset={kitting} notify={notify} onClose={() => setKitting(undefined)} />
        )}
      </ModalPresence>
      <ModalPresence>
        {installing?.documentId && (
          <CopyToProjectDialog
            asset={installing}
            projects={state.projects}
            notify={notify}
            onClose={() => setInstalling(undefined)}
          />
        )}
        {installing?.entryId && (
          <InstallDialog
            asset={installing}
            projects={state.projects}
            defaultProviders={state.settings.defaultProviders}
            notify={notify}
            onClose={() => setInstalling(undefined)}
          />
        )}
      </ModalPresence>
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
            <AddToLibrary
              {...props}
              onClose={() => setAdding(false)}
              onSourceAdded={() => {
                setAdding(false);
                props.navigate('sources');
              }}
              onEntryAdded={() => setAdding(false)}
            />
          </Suspense>
        )}
      </ModalPresence>
    </div>
  );
}
