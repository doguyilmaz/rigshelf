import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderPlus, Plus, X } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useRef, useState } from 'react';
import type { KitItem } from '../../src/api/schemas';
import type { AssetSummary } from '../../src/services/asset-model';
import type { KitSummary } from '../../src/services/Kits';
import { CatalogPage, type ShellProps } from '../app/CatalogPage';
import { call } from '../app/client';
import { handOffKit } from '../app/kit-handoff';
import { Segmented } from '../app/Segmented';
import { Button, focusOnMount, Modal, SearchBox, Spinner } from '../components';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import { Select } from '../Select';
import { kindNames } from './AssetRow';
import { useAssetMembers } from './useAssetMembers';

const Presets = lazy(() => import('./Presets').then((module) => ({ default: module.Presets })));

function KitVersions({
  family,
  query,
  pinned,
  busy,
  onPin,
}: {
  family: AssetSummary;
  query: string;
  pinned: string[];
  busy: boolean;
  onPin: (id: string) => void;
}): ReactNode {
  const members = useAssetMembers(family.id, { q: query, kitEligible: 'true' });
  return (
    <>
      <ul className="rs-pick-list">
        {members.data?.pages
          .flatMap((page) => page.items)
          .map((member) => (
            <li key={member.id}>
              <span>
                <strong>{member.name}</strong>
                <small>
                  {[member.source?.name, member.revisionLabel, member.digest?.slice(0, 10)]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
              {member.entryId && (
                <Button
                  variant="secondary"
                  aria-description={member.name}
                  disabled={busy || pinned.includes(member.entryId)}
                  onClick={() => onPin(member.entryId!)}
                >
                  {pinned.includes(member.entryId) ? t('Added') : t('Add')}
                </Button>
              )}
            </li>
          ))}
      </ul>
      {members.isPending && <Spinner />}
      {members.isError && (
        <p role="alert">
          {members.error.message}{' '}
          <Button onClick={() => void members.refetch()}>{t('Try again')}</Button>
        </p>
      )}
      {members.isSuccess && !members.data.pages[0]?.total && (
        <p>{t('No matching Skills or MCP servers.')}</p>
      )}
      {members.hasNextPage && (
        <Button disabled={members.isFetchingNextPage} onClick={() => void members.fetchNextPage()}>
          {t('Show more')}
        </Button>
      )}
    </>
  );
}

function AddItems({
  kit,
  pinned,
  onClose,
}: {
  kit: KitSummary;
  pinned: string[];
  onClose: () => void;
}): ReactNode {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState<AssetSummary>();
  const results = useInfiniteQuery({
    queryKey: ['kit-add-search', query.trim()],
    queryFn: ({ signal, pageParam }) =>
      call(
        'GET /api/v2/assets',
        { q: query.trim(), view: 'families', kitEligible: 'true', offset: pageParam, limit: 20 },
        { signal },
      ),
    initialPageParam: 0,
    getNextPageParam: (last) =>
      last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined,
  });
  const pin = useMutation({
    mutationFn: (entryId: string) => call('POST /api/v2/kit/pin', { id: kit.id, add: [entryId] }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['kits'] }),
        queryClient.invalidateQueries({ queryKey: ['kit-items'] }),
      ]);
    },
  });
  const items = results.data?.pages.flatMap((page) => page.items);
  return (
    <Modal title={t('Add to {{name}}', { name: kit.name })} onClose={onClose}>
      {family ? (
        <>
          <Button variant="ghost" onClick={() => setFamily(undefined)}>
            {t('Back to results')}
          </Button>
          <h3>{t('Choose a Snapshot')}</h3>
          <KitVersions
            family={family}
            query={query.trim()}
            pinned={pinned}
            busy={pin.isPending}
            onPin={(id) => pin.mutate(id)}
          />
        </>
      ) : (
        <>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t('Search Skills and MCP servers…')}
          />
          <ul className="rs-pick-list">
            {items?.map((item) => (
              <li key={item.id}>
                <span>
                  <strong>{item.name}</strong>
                  <small title={item.description}>{item.description}</small>
                </span>
                {item.familyId ? (
                  <Button
                    variant="secondary"
                    aria-description={item.name}
                    onClick={() => setFamily(item)}
                  >
                    {t('Choose a Snapshot')}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    aria-description={item.name}
                    disabled={pin.isPending || pinned.includes(item.entryId ?? '')}
                    onClick={() => item.entryId && pin.mutate(item.entryId)}
                  >
                    {pinned.includes(item.entryId ?? '') ? t('Added') : t('Add')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {results.isPending && <Spinner />}
          {results.isError && (
            <div role="alert">
              <p>{results.error.message}</p>
              <Button variant="secondary" onClick={() => void results.refetch()}>
                {t('Try again')}
              </Button>
            </div>
          )}
          {results.isSuccess && !items?.length && <p>{t('No matching Skills or MCP servers.')}</p>}
          {results.hasNextPage && (
            <Button
              variant="secondary"
              disabled={results.isFetchingNextPage}
              onClick={() => void results.fetchNextPage()}
            >
              {t('Show more')}
            </Button>
          )}
        </>
      )}
      {pin.isError && <p role="alert">{pin.error.message}</p>}
    </Modal>
  );
}

function NewKit({
  kits,
  onClose,
}: {
  kits: readonly KitSummary[];
  onClose: () => void;
}): ReactNode {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState(kits.find((kit) => kit.id === 'base')?.id ?? '');
  const create = useMutation({
    mutationFn: () =>
      call('POST /api/v2/kit/create', { name, description, parentId: parentId || null }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['kits'] });
      onClose();
    },
  });
  return (
    <Modal
      title={t('New kit')}
      subtitle={t('Start empty, then add the Skills and MCP servers you want.')}
      onClose={onClose}
    >
      <form
        className="rs-form"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <label>
          {t('Name')}
          <input
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Expo + Supabase"
          />
        </label>
        <label>
          {t('What is it for?')}
          <input
            autoComplete="off"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <Select
          label={t('Builds on')}
          value={parentId || 'none'}
          onValueChange={(value) => setParentId(value === 'none' ? '' : value)}
          options={[
            { value: 'none', label: t('Nothing') },
            ...kits.map((kit) => ({ value: kit.id, label: kit.name })),
          ]}
        />
        {create.isError && <p role="alert">{create.error.message}</p>}
        <div className="modal-actions">
          <Button variant="secondary" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            {t('Create kit')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function KitDetail({ kit, onUse }: { kit: KitSummary; onUse: () => void }): ReactNode {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const items = useQuery({
    queryKey: ['kit-items', kit.id],
    queryFn: () => call('GET /api/v2/kit/items', { id: kit.id }),
  });
  const unmatched = useQuery({
    queryKey: ['kit-unmatched', kit.id],
    queryFn: () => call('GET /api/v2/kit/unmatched', { id: kit.id }),
  });
  const [removed, setRemoved] = useState<KitItem>();
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['kit-items', kit.id] });
    await queryClient.invalidateQueries({ queryKey: ['kits'] });
  };
  const remove = useMutation({
    mutationFn: (item: KitItem) =>
      call('POST /api/v2/kit/pin', { id: kit.id, remove: [item.entryId] }),
    onSuccess: async (_, item) => {
      setRemoved(item);
      await refresh();
    },
  });
  const undo = useMutation({
    mutationFn: (item: KitItem) =>
      call(
        'POST /api/v2/kit/pin',
        item.pinned ? { id: kit.id, add: [item.entryId] } : { id: kit.id, restore: [item.entryId] },
      ),
    onSuccess: async () => {
      setRemoved(undefined);
      await refresh();
    },
  });
  return (
    <section className="rs-kit-detail">
      <div className="rs-section-head">
        <h2>{kit.name}</h2>
        <span className="rs-muted">
          {kit.parentName ? t('Builds on {{name}}', { name: kit.parentName }) : kit.description}
        </span>
        <span className="rs-spacer" />
        <Button variant="secondary" onClick={() => setAdding(true)}>
          <Plus size={15} /> {t('Add items')}
        </Button>
        <Button onClick={onUse}>
          <FolderPlus size={15} /> {t('Use for a project')}
        </Button>
      </div>
      {items.isPending ? (
        <Spinner />
      ) : items.isError ? (
        <p role="alert">{items.error.message}</p>
      ) : items.data.length === 0 ? (
        <p className="rs-muted">
          {t('This kit is empty. Add the Skills and MCP servers it should bring.')}
        </p>
      ) : (
        <ul className="rs-kit-items">
          {items.data.map((item) => (
            <li key={item.entryId}>
              <span>
                <strong>{item.name}</strong>
                <small>
                  {t(kindNames[item.kind as keyof typeof kindNames] ?? item.kind)}
                  {item.pinned
                    ? `, ${t('added by you')}`
                    : item.inherited
                      ? `, ${t('from the parent kit')}`
                      : `, ${t('chosen by this kit’s rules')}`}
                </small>
              </span>
              <button
                type="button"
                className="rs-icon-button"
                aria-label={t('Remove {{name}} from this kit', { name: item.name })}
                title={t('Remove from this kit')}
                disabled={remove.isPending || undo.isPending}
                onClick={() => remove.mutate(item)}
              >
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!!unmatched.data?.length && (
        <details className="rs-kit-note">
          <summary>
            {t('Not in your Library yet ({{count}})', { count: unmatched.data.length })}
          </summary>
          <p className="rs-muted">
            {t('This kit suggests these, but setup skips them until they are in your Library.')}
          </p>
          <p>{unmatched.data.join(', ')}</p>
        </details>
      )}
      {removed && (
        <p className="rs-kit-undo" role="status">
          {t('Removed {{name}} from this kit.', { name: removed.name })}{' '}
          <button
            type="button"
            className="inline-button"
            ref={focusOnMount}
            disabled={undo.isPending}
            onClick={() => undo.mutate(removed)}
          >
            {t('Undo')}
          </button>
        </p>
      )}
      {(remove.isError || undo.isError) && (
        <p role="alert">{(remove.error ?? undo.error)?.message}</p>
      )}
      <ModalPresence>
        {adding && (
          <AddItems
            kit={kit}
            pinned={(items.data ?? []).filter((item) => item.pinned).map((item) => item.entryId)}
            onClose={() => setAdding(false)}
          />
        )}
      </ModalPresence>
    </section>
  );
}

export function KitsHome(props: ShellProps): ReactNode {
  const [view, setView] = useState<'overview' | 'advanced'>('overview');
  const [shelf, setShelf] = useState('all');
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const detail = useRef<HTMLDivElement>(null);
  const kits = useQuery({ queryKey: ['kits'], queryFn: () => call('GET /api/v2/kits') });
  const shelves = useQuery({
    queryKey: ['shelves'],
    queryFn: () => call('GET /api/v2/shelves'),
    staleTime: Infinity,
  });
  const list = (kits.data ?? []).filter((kit) => shelf === 'all' || kit.shelf === shelf);
  const current = list.find((kit) => kit.id === selected) ?? list[0];
  const counts = new Map<string, number>();
  for (const kit of kits.data ?? []) counts.set(kit.shelf, (counts.get(kit.shelf) ?? 0) + 1);
  return (
    <div className="rs-page rs-kits">
      <header className="rs-page-head">
        <div>
          <h1>{t('Kits')}</h1>
          <p>
            {t('Ready-made selections for a kind of project. Pick one when you set a project up.')}
          </p>
        </div>
        <div className="rs-head-actions">
          <Segmented<'overview' | 'advanced'>
            label={t('View')}
            value={view}
            onChange={setView}
            options={[
              { value: 'overview', label: t('Overview') },
              { value: 'advanced', label: t('Advanced') },
            ]}
          />
          {view === 'overview' && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={15} /> {t('New kit')}
            </Button>
          )}
        </div>
      </header>
      {view === 'advanced' ? (
        <Suspense fallback={<Spinner />}>
          <CatalogPage shell={props}>{(full) => <Presets {...full} embedded />}</CatalogPage>
        </Suspense>
      ) : kits.isPending ? (
        <Spinner />
      ) : kits.isError ? (
        <p role="alert">{kits.error.message}</p>
      ) : (
        <div className="rs-library-layout">
          <nav className="rs-shelves" aria-label={t('Categories')}>
            <button type="button" aria-pressed={shelf === 'all'} onClick={() => setShelf('all')}>
              <span>{t('All kits')}</span>
              <small>{kits.data.length}</small>
            </button>
            {(shelves.data ?? [])
              .filter((item) => counts.get(item.id))
              .map((item) => (
                <button
                  type="button"
                  key={item.id}
                  aria-pressed={shelf === item.id}
                  onClick={() => setShelf(item.id)}
                >
                  <span>{t(item.label)}</span>
                  <small>{counts.get(item.id)}</small>
                </button>
              ))}
          </nav>
          <div className="rs-kits-main">
            <ul className="rs-kit-grid">
              {list.map((kit) => (
                <li key={kit.id}>
                  <button
                    type="button"
                    aria-pressed={current?.id === kit.id}
                    onClick={() => {
                      setSelected(kit.id);
                      detail.current?.scrollIntoView({ block: 'nearest' });
                    }}
                  >
                    <strong>{kit.name}</strong>
                    <small>
                      {kit.parentName
                        ? t('Builds on {{name}}', { name: kit.parentName })
                        : t('Starting point')}
                    </small>
                    <span className="rs-kit-meta">
                      {kit.stacks.slice(0, 4).map((stack) => (
                        <span key={stack}>{stack}</span>
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {current && (
              <div className="rs-kit-detail-slot" ref={detail}>
                <KitDetail
                  key={current.id}
                  kit={current}
                  onUse={() => {
                    handOffKit(current.id);
                    props.navigate('setup');
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}
      <ModalPresence>
        {creating && kits.data && <NewKit kits={kits.data} onClose={() => setCreating(false)} />}
      </ModalPresence>
    </div>
  );
}
