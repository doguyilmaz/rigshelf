import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, ChevronRight, RefreshCw, Undo2 } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import type { ApplyUpdates, UpdateReceipt } from '../../src/api/schemas';
import { updatedFolderCount } from '../../src/core/update-receipt';
import type { ProjectSummary } from '../../src/core/workbench-state';
import { formatDate } from '../api';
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
  groupUpdates,
  shortRevision,
  type UpdateSelection,
} from './update-versions';

const PREVIEW = 6;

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
  const [pageSize, setPageSize] = useState(PREVIEW);
  const [otherSize, setOtherSize] = useState(PREVIEW);
  const [batch, setBatch] = useState<ReturnType<typeof eligibleFolders>>();
  const check = useMutation({
    mutationFn: () => call('POST /api/v2/updates/check', {}),
    onSuccess: async (summary) => {
      notify(
        summary.failed.length
          ? `${summary.failed[0].source} · ${summary.failed[0].error}`
          : summary.applied
            ? t(
                'Checked {{sources}} sources, {{count}} new revisions, {{updated}} updated automatically.',
                {
                  sources: summary.sources,
                  count: summary.imported,
                  updated: countText(summary.applied, 'folder'),
                },
              )
            : t('Checked {{sources}} sources, {{count}} new revisions.', {
                sources: summary.sources,
                count: summary.imported,
              }),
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
  const ready = eligibleFolders(
    updatable.flatMap((asset) => asset.sources),
    projectId,
  );
  const busy = apply.isPending || undo.isPending || check.isPending;
  const updated = receipt ? updatedFolderCount(receipt) : 0;
  const card = (asset: AssetUpdates) =>
    data && (
      <UpdateAsset
        key={asset.key}
        asset={asset}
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
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setApplyError(undefined);
              setBatch(ready);
            }}
          >
            {t(projectId ? 'Update this project' : 'Update all')} ({updatable.length})
          </Button>
        )}
      </div>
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
        <p className="rs-muted">
          {t(
            data?.lastCheck
              ? 'Everything with a known source is on its newest saved version.'
              : 'Not checked yet',
          )}
        </p>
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
              <ul className="rs-update-list">{newer.slice(0, pageSize).map(card)}</ul>
              {pageSize < newer.length && (
                <Button variant="ghost" onClick={() => setPageSize(pageSize + PREVIEW * 2)}>
                  {t('Show more')} ({newer.length - pageSize})
                </Button>
              )}
            </>
          )}
          {differing.length > 0 && (
            <details className="rs-update-others" open={!newer.length}>
              <summary>
                <ChevronRight size={14} aria-hidden />
                {t('Differs from its source, never updated automatically')}
                <small>{differing.length}</small>
              </summary>
              <p className="rs-muted">
                {t(
                  'These copies were edited on this machine, or only share a name with a known source. Compare one before replacing it.',
                )}
              </p>
              <ul className="rs-update-list">{differing.slice(0, otherSize).map(card)}</ul>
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
                'Each unchanged older copy is replaced with the newest saved version from its source. Edited copies stay as they are, and you can undo right after.',
              )}
            </p>
            <ul className="rs-batch-list">
              {updatable.flatMap((asset) =>
                asset.sources
                  .filter((source) => eligibleFolders([source], projectId).count > 0)
                  .map((source) => (
                    <li key={source.group.key}>
                      <strong>{asset.name}</strong>
                      <small>{source.group.source?.name}</small>
                      {source.group.latestRevision && (
                        <span className="rs-version-ref">
                          <ArrowRight size={12} aria-hidden />
                          <code>{shortRevision(source.group.latestRevision)}</code>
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
