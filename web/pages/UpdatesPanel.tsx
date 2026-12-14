import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Library,
  RefreshCw,
  Undo2,
} from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import type { ApplyUpdates, UpdateReceipt } from '../../src/api/schemas';
import { updatedFolderCount } from '../../src/core/update-receipt';
import type { ProjectSummary } from '../../src/core/workbench-state';
import { formatDate, formatDay } from '../api';
import { call, invalidateCatalog, queryClient } from '../app/client';
import { useUpdates } from '../app/useUpdates';
import { Button, Modal, Spinner } from '../components';
import { countText } from '../format';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import { UpdateAsset } from './UpdateAsset';
import { UpdateComparison } from './UpdateComparison';
import {
  type AssetUpdates,
  eligibleFolders,
  groupBySource,
  groupUpdates,
  isHash,
  type SourceUpdates,
  type UpdateSelection,
} from './update-versions';

const PREVIEW = 6;
const SOURCES_PREVIEW = 8;
const NAMED_ITEMS = 4;

interface Batch {
  assets: AssetUpdates[];
  count: number;
  paths: string[];
}

function SourceUpdateGroup({
  source,
  projectId,
  busy,
  onUpdate,
  children,
}: {
  source: SourceUpdates;
  projectId?: string;
  busy: boolean;
  onUpdate: (assets: AssetUpdates[]) => void;
  children: (asset: AssetUpdates) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const updatable = source.assets.filter(
    (asset) => eligibleFolders(asset.sources, projectId).count > 0,
  );
  const names = source.assets.slice(0, NAMED_ITEMS).map((asset) => asset.name);
  const more = source.assets.length - names.length;
  return (
    <li className="rs-update-source" data-open={open}>
      <div className="rs-update-head">
        <button
          type="button"
          className="rs-update-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="rs-update-icon">
            <Library size={19} aria-hidden />
          </span>
          <span className="rs-update-identity">
            <strong>{source.name}</strong>
            <small>
              {[
                t('{{count}} items have a newer version', { count: source.assets.length }),
                source.savedAt &&
                  t('available since {{date}}', { date: formatDay(source.savedAt) }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            <small>
              {names.join(', ')}
              {more > 0 && ` ${t('and {{count}} more', { count: more })}`}
            </small>
          </span>
          <ChevronDown className="rs-disclosure" size={16} aria-hidden />
        </button>
        {updatable.length > 0 && (
          <Button
            variant="secondary"
            disabled={busy}
            aria-description={source.name}
            onClick={() => onUpdate(updatable)}
          >
            {t('Update {{count}}', { count: updatable.length })}
          </Button>
        )}
      </div>
      {open && <ul className="rs-update-list rs-update-nested">{source.assets.map(children)}</ul>}
    </li>
  );
}

const hasState = (asset: AssetUpdates, wanted: (state: string) => boolean) =>
  asset.sources.some((source) => source.versions.some((version) => wanted(version.state)));

export function UpdatesPanel({
  projects,
  notify,
  projectId,
  client,
  hideWhenCurrent = false,
}: {
  projects: ProjectSummary[];
  notify: (text: string, error?: boolean) => void;
  projectId?: string;
  client?: string;
  hideWhenCurrent?: boolean;
}): ReactNode {
  const list = useUpdates(projectId);
  const data = list.data;
  const assets = useMemo(
    () => groupUpdates(data?.groups ?? [], client, projectId),
    [data, client, projectId],
  );
  const receiptScope = `${projectId ?? 'all'}:${client ?? 'all'}`;
  const receiptQuery = useQuery<UpdateReceipt | null>({
    queryKey: ['update-receipt', receiptScope],
    queryFn: () =>
      queryClient.getQueryData<UpdateReceipt | null>(['update-receipt', receiptScope]) ?? null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
  const receipt = receiptQuery.data ?? undefined;
  const setReceipt = (next: UpdateReceipt | undefined) => {
    queryClient.setQueryData(['update-receipt', receiptScope], next ?? null);
  };
  const [selection, setSelection] = useState<UpdateSelection>();
  const [applyError, setApplyError] = useState<string>();
  const [pageSize, setPageSize] = useState(SOURCES_PREVIEW);
  const [otherSize, setOtherSize] = useState(PREVIEW);
  const [batch, setBatch] = useState<Batch>();
  const check = useMutation({
    mutationFn: () => call('POST /api/v2/updates/check', {}),
    onSuccess: async (summary) => {
      const checked = summary.applied
        ? t(
            'Checked {{sources}} sources, {{count}} new versions, {{updated}} updated automatically.',
            {
              sources: summary.sources,
              count: summary.imported,
              updated: countText(summary.applied, 'folder'),
            },
          )
        : t('Checked {{sources}} sources, {{count}} new versions.', {
            sources: summary.sources,
            count: summary.imported,
          });
      notify(
        summary.failed.length
          ? `${checked} ${t(
              projectId
                ? 'Some items could not be checked ({{count}}); Inbox lists them.'
                : 'Some items could not be checked ({{count}})',
              { count: summary.failed.length },
            )}`
          : checked,
        Boolean(summary.failed.length),
      );
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  const apply = useMutation({
    mutationFn: (input: typeof ApplyUpdates.Type) => {
      setApplyError(undefined);
      return call('POST /api/v2/updates/apply', input);
    },
    onSuccess: async (result) => {
      if (result.items.length) setReceipt(result);
      if (result.failed?.length && !result.items.length) {
        if (selection || batch) setApplyError(result.failed[0].error);
        else notify(result.failed[0].error, true);
      } else {
        setSelection(undefined);
        setBatch(undefined);
        if (result.failed?.length) notify(result.failed[0].error, true);
      }
      await invalidateCatalog();
    },
    onError: (error) => {
      if (selection || batch) setApplyError(error.message);
      else notify(error.message, true);
    },
  });
  const autoPolicy = useMutation({
    mutationFn: (autoKeys: string[]) => call('POST /api/v2/updates/policy', { autoKeys }),
    onSuccess: () => invalidateCatalog(),
    onError: (error) => notify(error.message, true),
  });
  const undo = useMutation({
    mutationFn: (receiptId: string) => call('POST /api/v2/updates/undo', { receiptId }),
    onSuccess: async () => {
      for (const query of queryClient.getQueryCache().findAll({ queryKey: ['update-receipt'] }))
        queryClient.setQueryData(query.queryKey, null);
      notify(t('Restored the previous files.'));
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  const newer = assets.filter((asset) => hasState(asset, (state) => state === 'update'));
  const differing = assets.filter(
    (asset) => !newer.includes(asset) && hasState(asset, (state) => state !== 'current'),
  );
  const current = assets.length - newer.length - differing.length;
  const updatable = newer.filter((asset) => eligibleFolders(asset.sources, projectId).count > 0);
  const confirmBatch = (chosen: AssetUpdates[]) => {
    setApplyError(undefined);
    setBatch({
      assets: chosen,
      ...eligibleFolders(
        chosen.flatMap((asset) => asset.sources),
        projectId,
      ),
    });
  };
  const rows = useMemo(
    () =>
      groupBySource(newer).flatMap((source): (SourceUpdates | AssetUpdates)[] =>
        source.key && source.assets.length > 1 ? [source] : source.assets,
      ),
    [newer],
  );
  const busy = apply.isPending || undo.isPending || check.isPending;
  const updated = receipt ? updatedFolderCount(receipt) : 0;
  const card = (asset: AssetUpdates, grouped = false) =>
    data && (
      <UpdateAsset
        key={asset.key}
        asset={asset}
        grouped={grouped}
        projects={projects}
        projectId={projectId}
        busy={busy}
        autoKeys={data.policy.autoKeys}
        globalAuto={data.policy.mode === 'auto'}
        savingPolicy={autoPolicy.isPending}
        onApply={(paths) => apply.mutate({ paths })}
        onSelect={(next) => {
          setApplyError(undefined);
          setSelection(next);
        }}
        onAuto={(key, enable) =>
          autoPolicy.mutate(
            enable
              ? [...new Set([...data.policy.autoKeys, key])]
              : data.policy.autoKeys.filter((id) => id !== key),
          )
        }
      />
    );
  const failures = projectId ? [] : (data?.lastCheck?.failed ?? []);
  const failedGroups = new Map<
    string,
    { source: string; error: string; items: string[]; count: number }
  >();
  for (const { source, error, item } of failures) {
    const key = `${source}\n${error}`;
    const group = failedGroups.get(key) ?? { source, error, items: [], count: 0 };
    if (item) group.items.push(item);
    group.count += 1;
    failedGroups.set(key, group);
  }
  if (hideWhenCurrent && list.isSuccess && !newer.length && !differing.length && !receipt)
    return null;
  return (
    <section className="rs-inbox-section rs-updates">
      <div className="rs-section-head">
        <h2>{t(projectId ? 'Updates in this project' : 'Updates')}</h2>
        {data?.lastCheck && (
          <span className="rs-muted">
            {t('Checked {{date}}', { date: formatDate(data.lastCheck.at) })}
          </span>
        )}
        <span className="rs-spacer" />
        <Button variant="ghost" disabled={busy || !list.isSuccess} onClick={() => check.mutate()}>
          <RefreshCw size={14} className={check.isPending ? 'rs-spin' : undefined} />
          {t(check.isPending ? 'Checking…' : 'Check now')}
        </Button>
        {updatable.length > 1 && (
          <Button variant="secondary" disabled={busy} onClick={() => confirmBatch(updatable)}>
            {t(projectId ? 'Update this project' : 'Update all')} ({updatable.length})
          </Button>
        )}
      </div>
      {!!failures.length && (
        <details className="rs-check-failed">
          <summary>
            <ChevronRight size={14} aria-hidden />
            {t('Some items could not be checked ({{count}})', { count: failures.length })}
          </summary>
          <ul>
            {[...failedGroups.values()].map(({ source, error, items, count }) => (
              <li key={`${source}\n${error}`}>
                <strong>{source}</strong>{' '}
                <span className="rs-muted">
                  {items.length
                    ? `${items.join(', ')} · `
                    : count > 1
                      ? `${countText(count, 'item')} · `
                      : ''}
                  {error}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {receipt && (
        <div className="rs-receipt" role="status">
          <span>
            <Check size={15} aria-hidden />{' '}
            {updated === 1
              ? t('Updated 1 copy.')
              : updated
                ? t('Updated {{count}} copies.', { count: updated })
                : t('The update stopped after changing some files.')}
          </span>
          <Button variant="ghost" disabled={busy} onClick={() => undo.mutate(receipt.id)}>
            <Undo2 size={14} /> {t('Undo')}
          </Button>
        </div>
      )}
      {list.isPending ? (
        <Spinner />
      ) : list.isError ? (
        <p role="alert">
          {list.error.message} <Button onClick={() => void list.refetch()}>{t('Try again')}</Button>
        </p>
      ) : !data || (!newer.length && !differing.length) ? (
        !receipt || data?.lastCheck ? (
          <p className="rs-muted">
            {t(
              data?.lastCheck ? 'Everything with a known source is up to date.' : 'Not checked yet',
            )}
          </p>
        ) : null
      ) : (
        <>
          {newer.length > 0 && (
            <>
              <p className="rs-updates-intro">
                {t(
                  newer.length === 1
                    ? 'One item has a newer version from the source it was installed from.'
                    : '{{count}} items have a newer version from the source they were installed from.',
                  { count: newer.length },
                )}{' '}
                {t(
                  'Open one to see what changes. Copies you edited are kept until you replace them yourself.',
                )}
              </p>
              <ul className="rs-update-list">
                {rows.slice(0, pageSize).map((row) =>
                  'assets' in row ? (
                    <SourceUpdateGroup
                      key={row.key}
                      source={row}
                      projectId={projectId}
                      busy={busy}
                      onUpdate={confirmBatch}
                    >
                      {(asset) => card(asset, true)}
                    </SourceUpdateGroup>
                  ) : (
                    card(row)
                  ),
                )}
              </ul>
              {pageSize < rows.length && (
                <Button variant="ghost" onClick={() => setPageSize(pageSize + SOURCES_PREVIEW * 2)}>
                  {t('Show more')} ({rows.length - pageSize})
                </Button>
              )}
            </>
          )}
          {differing.length > 0 && (
            <details className="rs-update-others" open={!newer.length}>
              <summary>
                <ChevronRight size={14} aria-hidden />
                {t('Edited copies, not updated automatically')}
                <small>{differing.length}</small>
              </summary>
              <p className="rs-muted">
                {t(
                  'These copies were edited on this machine, or only share a name with a known source. Compare one before replacing it.',
                )}
              </p>
              <ul className="rs-update-list">
                {differing.slice(0, otherSize).map((asset) => card(asset))}
              </ul>
              {otherSize < differing.length && (
                <Button variant="ghost" onClick={() => setOtherSize(otherSize + PREVIEW * 2)}>
                  {t('Show more')} ({differing.length - otherSize})
                </Button>
              )}
            </details>
          )}
          {current > 0 && (
            <p className="rs-muted rs-updates-current">
              <Check size={13} aria-hidden />{' '}
              {t(current === 1 ? '1 item is up to date.' : '{{count}} items are up to date.', {
                count: current,
              })}
            </p>
          )}
        </>
      )}
      <ModalPresence>
        {batch && (
          <Modal
            title={
              batch.count === 1
                ? t('Update 1 copy?')
                : t('Update {{count}} copies?', { count: batch.count })
            }
            closeDisabled={busy}
            onClose={() => setBatch(undefined)}
          >
            <p>
              {t(
                'Each unchanged older copy is replaced with the newest version from its source. Copies you edited stay as they are, and you can undo right after.',
              )}
            </p>
            <ul className="rs-batch-list">
              {batch.assets.flatMap((asset) =>
                asset.sources
                  .filter((source) => eligibleFolders([source], projectId).count > 0)
                  .map((source) => (
                    <li key={source.group.key}>
                      <strong>{asset.name}</strong>
                      <small>{source.group.source?.name}</small>
                      {source.group.latestRevision && !isHash(source.group.latestRevision) && (
                        <span className="rs-version-ref">
                          <ArrowRight size={12} aria-hidden />
                          <code>{source.group.latestRevision}</code>
                        </span>
                      )}
                    </li>
                  )),
              )}
            </ul>
            {applyError && (
              <p className="rs-chat-error" role="alert">
                {applyError}
              </p>
            )}
            <div className="modal-actions">
              <Button variant="secondary" disabled={busy} onClick={() => setBatch(undefined)}>
                {t('Cancel')}
              </Button>
              <Button disabled={busy} onClick={() => apply.mutate({ paths: batch.paths })}>
                {t('Update')}
              </Button>
            </div>
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {selection && (
          <UpdateComparison
            selection={selection}
            projects={projects}
            projectId={projectId}
            busy={apply.isPending}
            applyError={applyError}
            onClose={() => {
              setApplyError(undefined);
              setSelection(undefined);
            }}
            onApply={(input) => apply.mutate(input)}
          />
        )}
      </ModalPresence>
    </section>
  );
}
