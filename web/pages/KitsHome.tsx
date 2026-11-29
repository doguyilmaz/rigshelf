import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderPlus, Plus, X } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import type { AssetPage } from '../../src/services/asset-model';
import type { KitItem, KitSummary } from '../../src/services/Kits';
import type { Shelf } from '../../src/services/shelves';
import { v2 } from '../app/client';
import { Button, Modal, SearchBox, Spinner } from '../components';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import type { PageProps } from '../main';
import { Select } from '../Select';
import { kindNames } from './AssetRow';

const Presets = lazy(() => import('./Presets').then((module) => ({ default: module.Presets })));

function AddItems({ kit, onClose }: { kit: KitSummary; onClose: () => void }): ReactNode {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const results = useQuery({
    queryKey: ['kit-add-search', query],
    queryFn: ({ signal }) => v2<AssetPage>('assets', { q: query, limit: 20 }, { signal }),
    enabled: query.trim().length > 1,
  });
  const pin = useMutation({
    mutationFn: (entryId: string) =>
      v2('kit/pin', {}, { method: 'POST', body: { id: kit.id, add: [entryId] } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['kit-items', kit.id] }),
  });
  const items = results.data?.items.filter(
    (item) => item.entryId && (item.kind === 'skill' || item.kind === 'mcp'),
  );
  return (
    <Modal title={t('Add to {{name}}', { name: kit.name })} onClose={onClose}>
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
              <small>{item.description}</small>
            </span>
            <Button
              variant="secondary"
              disabled={pin.isPending}
              onClick={() => item.entryId && pin.mutate(item.entryId)}
            >
              {t('Add')}
            </Button>
          </li>
        ))}
      </ul>
      {pin.isError && <p role="alert">{pin.error.message}</p>}
    </Modal>
  );
}

function NewKit({ kits, onClose }: { kits: KitSummary[]; onClose: () => void }): ReactNode {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState(kits.find((kit) => kit.id === 'base')?.id ?? '');
  const create = useMutation({
    mutationFn: () =>
      v2<KitSummary>(
        'kit/create',
        {},
        {
          method: 'POST',
          body: { name, description, parentId: parentId || null },
        },
      ),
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
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Expo + Supabase"
          />
        </label>
        <label>
          {t('What is it for?')}
          <input value={description} onChange={(event) => setDescription(event.target.value)} />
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
    queryFn: () => v2<KitItem[]>('kit/items', { id: kit.id }),
  });
  const remove = useMutation({
    mutationFn: (entryId: string) =>
      v2('kit/pin', {}, { method: 'POST', body: { id: kit.id, remove: [entryId] } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['kit-items', kit.id] });
      await queryClient.invalidateQueries({ queryKey: ['kits'] });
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
                      : item.reasons.length
                        ? `, ${item.reasons[0]}`
                        : ''}
                </small>
              </span>
              <button
                type="button"
                className="rs-icon-button"
                aria-label={t('Remove {{name}} from this kit', { name: item.name })}
                title={t('Remove from this kit')}
                disabled={remove.isPending}
                onClick={() => remove.mutate(item.entryId)}
              >
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <ModalPresence>
        {adding && <AddItems kit={kit} onClose={() => setAdding(false)} />}
      </ModalPresence>
    </section>
  );
}

export function KitsHome(props: PageProps): ReactNode {
  const [view, setView] = useState<'overview' | 'advanced'>('overview');
  const [shelf, setShelf] = useState('all');
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const kits = useQuery({ queryKey: ['kits'], queryFn: () => v2<KitSummary[]>('kits') });
  const shelves = useQuery({
    queryKey: ['shelves'],
    queryFn: () => v2<Shelf[]>('shelves'),
    staleTime: Infinity,
  });
  const list = (kits.data ?? []).filter((kit) => shelf === 'all' || kit.shelf === shelf);
  const current = kits.data?.find((kit) => kit.id === selected) ?? list[0];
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
          <div className="rs-segmented" role="radiogroup" aria-label={t('View')}>
            <button
              type="button"
              role="radio"
              aria-checked={view === 'overview'}
              onClick={() => setView('overview')}
            >
              {t('Overview')}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={view === 'advanced'}
              onClick={() => setView('advanced')}
            >
              {t('Rules and inheritance')}
            </button>
          </div>
          <Button onClick={() => setCreating(true)}>
            <Plus size={15} /> {t('New kit')}
          </Button>
        </div>
      </header>
      {view === 'advanced' ? (
        <Suspense fallback={<Spinner />}>
          <Presets {...props} />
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
                    onClick={() => setSelected(kit.id)}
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
            {current && <KitDetail kit={current} onUse={() => props.navigate('setup')} />}
          </div>
        </div>
      )}
      <ModalPresence>
        {creating && kits.data && <NewKit kits={kits.data} onClose={() => setCreating(false)} />}
      </ModalPresence>
    </div>
  );
}
