import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, RefreshCw, Undo2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { UpdateList, UpdateReceipt } from '../../src/services/Updates';
import { shortPath } from '../api';
import { call, invalidateCatalog } from '../app/client';
import { Button, Modal, Spinner } from '../components';
import { DiffHunks } from '../DiffHunks';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';

type Group = UpdateList['groups'][number];
const PREVIEW = 8;

const stateLabel = {
  update: 'Update available',
  edited: 'Edited locally',
  current: 'Up to date',
  unknown: 'No upstream',
};

function DiffView({
  path,
  onClose,
  onApply,
}: {
  path: string;
  onClose: () => void;
  onApply: (force: boolean) => void;
}): ReactNode {
  const diff = useQuery({
    queryKey: ['update-diff', path],
    queryFn: () => call('GET /api/v2/updates/diff', { path }),
  });
  return (
    <Modal
      title={diff.data ? t('Changes for {{name}}', { name: diff.data.name }) : t('Changes')}
      subtitle={shortPath(path)}
      wide
      onClose={onClose}
    >
      {diff.isPending ? (
        <Spinner />
      ) : diff.isError ? (
        <p role="alert">{diff.error.message}</p>
      ) : (
        <div className="rs-diff">
          <ul className="rs-diff-files">
            {diff.data.files
              .filter((file) => file.status !== 'same')
              .map((file) => (
                <li key={file.file}>
                  <code>{file.file}</code>{' '}
                  <small>
                    {t(
                      file.status === 'added'
                        ? 'new file'
                        : file.status === 'removed'
                          ? 'Removed'
                          : 'changed',
                    )}
                  </small>
                </li>
              ))}
          </ul>
          {diff.data.hunks.length === 0 ? (
            <p className="rs-muted">{t('SKILL.md is the same; only supporting files differ.')}</p>
          ) : (
            <DiffHunks hunks={diff.data.hunks} />
          )}
          <p className="rs-muted">
            {t(
              'Removed lines are your installed copy; added lines come from the latest upstream revision.',
            )}
          </p>
          <div className="modal-actions">
            <Button variant="secondary" onClick={onClose}>
              {t('Keep my copy')}
            </Button>
            <Button onClick={() => onApply(diff.data.state === 'edited')}>
              {diff.data.state === 'edited' ? t('Replace with latest') : t('Update')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function GroupRow({
  group,
  projects,
  onApply,
  onDiff,
  busy,
  auto,
  onAuto,
}: {
  group: Group;
  projects: ProjectSummary[];
  onApply: (paths: string[]) => void;
  onDiff: (path: string) => void;
  busy: boolean;
  auto: boolean;
  onAuto: (enabled: boolean) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const outdated = group.installs.filter((install) => install.state === 'update');
  const edited = group.installs.filter((install) => install.state === 'edited');
  const projectName = (id: string | null) =>
    id ? (projects.find((project) => project.id === id)?.name ?? t('Project')) : t('Global');
  return (
    <li className="rs-update" data-open={open}>
      <div className="rs-update-head">
        <button
          type="button"
          className="rs-update-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDown size={15} aria-hidden />
          <span className="rs-update-name">{group.name}</span>
          <span className="rs-update-source">{group.source?.name}</span>
        </button>
        <span className="rs-update-counts">
          {outdated.length > 0 && (
            <mark>{t('{{count}} outdated', { count: outdated.length })}</mark>
          )}
          {edited.length > 0 && (
            <span className="rs-tag">{t('{{count}} edited', { count: edited.length })}</span>
          )}
        </span>
        <Button
          variant="secondary"
          disabled={busy || !outdated.length || group.kind !== 'skill'}
          onClick={() => onApply(outdated.map((install) => install.path))}
          title={group.kind === 'skill' ? undefined : t('MCP updates go through project setup.')}
        >
          {t('Update everywhere')}
        </Button>
      </div>
      {open && (
        <ul className="rs-update-installs">
          <li className="rs-update-auto">
            <label className="rs-check">
              <input
                type="checkbox"
                checked={auto}
                onChange={(event) => onAuto(event.target.checked)}
              />
              {t('Always update {{name}} silently', { name: group.name })}
            </label>
          </li>
          {group.installs.map((install) => (
            <li key={install.path}>
              <span className="rs-install-where">
                <strong>{projectName(install.projectId)}</strong>
                <small>
                  {install.provider}, {shortPath(install.path)}
                </small>
              </span>
              <span className="rs-install-state" data-state={install.state}>
                {t(stateLabel[install.state])}
              </span>
              {install.state !== 'current' && install.state !== 'unknown' && (
                <Button variant="ghost" onClick={() => onDiff(install.path)}>
                  {t('Compare')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function UpdatesPanel({
  projects,
  notify,
  projectId,
  hideWhenCurrent = false,
}: {
  projects: ProjectSummary[];
  notify: (text: string, error?: boolean) => void;
  projectId?: string;
  /** Renders nothing when every installed copy is current. */
  hideWhenCurrent?: boolean;
}): ReactNode {
  const list = useQuery({
    queryKey: projectId ? ['updates', projectId] : ['updates'],
    queryFn: () => call('GET /api/v2/updates', { project: projectId }),
  });
  const [diffPath, setDiffPath] = useState<string>();
  const [receipt, setReceipt] = useState<UpdateReceipt>();
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [showEdited, setShowEdited] = useState(false);
  const check = useMutation({
    mutationFn: () => call('POST /api/v2/updates/check', {}),
    onSuccess: async (summary) => {
      notify(
        summary.failed.length
          ? t('Checked {{sources}} sources; {{failed}} could not be reached.', {
              sources: summary.sources,
              failed: summary.failed.length,
            })
          : t('Checked {{sources}} sources, {{count}} new revisions.', {
              sources: summary.sources,
              count: summary.imported,
            }),
        summary.failed.length > 0,
      );
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  const apply = useMutation({
    mutationFn: (input: { paths: string[]; force?: boolean }) =>
      call('POST /api/v2/updates/apply', input),
    onSuccess: async (result) => {
      setReceipt(result.items.length ? result : undefined);
      setDiffPath(undefined);
      setConfirming(false);
      notify(
        result.failed?.length
          ? t('Updated {{count}} copies; {{failed}} need attention: {{first}}', {
              count: result.items.length,
              failed: result.failed.length,
              first: result.failed[0].error,
            })
          : t('Updated {{count}} installed copies.', { count: result.items.length }),
        Boolean(result.failed?.length),
      );
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  const autoPolicy = useMutation({
    mutationFn: (autoKeys: string[]) => call('POST /api/v2/updates/policy', { autoKeys }),
    onSuccess: () => invalidateCatalog(),
    onError: (error) => notify(error.message, true),
  });
  const undo = useMutation({
    mutationFn: (receiptId: string) => call('POST /api/v2/updates/undo', { receiptId }),
    onSuccess: async () => {
      setReceipt(undefined);
      notify('Restored the previous files.');
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  const data = list.data;
  const outdated = data?.groups
    .filter((group) => group.kind === 'skill')
    .flatMap((group) =>
      group.installs.filter((install) => install.state === 'update').map((install) => install.path),
    );
  if (hideWhenCurrent && (!data || data.counts.update + data.counts.edited === 0)) return null;
  return (
    <section className="rs-inbox-section rs-updates">
      <div className="rs-section-head">
        <h2>
          {projectId ? t('Updates in this project') : t('Updates')}{' '}
          {Boolean(data?.counts.update) && <small>{data?.counts.update}</small>}
        </h2>
        {data && (
          <span className="rs-muted">
            {data?.lastCheck
              ? t('Checked {{date}}', { date: new Date(data.lastCheck.at).toLocaleString() })
              : t('Not checked yet')}
          </span>
        )}
        <span className="rs-spacer" />
        <Button variant="ghost" disabled={check.isPending} onClick={() => check.mutate()}>
          <RefreshCw size={15} className={check.isPending ? 'rs-spin' : undefined} />{' '}
          {check.isPending ? t('Checking…') : t('Check now')}
        </Button>
        {Boolean(outdated?.length) && (
          <Button
            disabled={apply.isPending}
            onClick={() =>
              outdated && (projectId ? apply.mutate({ paths: outdated }) : setConfirming(true))
            }
          >
            {projectId ? t('Update this project') : t('Update all')}
          </Button>
        )}
      </div>
      {receipt && (
        <div className="rs-receipt" role="status">
          <span>{t('Updated {{count}} installed copies.', { count: receipt.items.length })}</span>
          <Button variant="ghost" disabled={undo.isPending} onClick={() => undo.mutate(receipt.id)}>
            <Undo2 size={15} /> {t('Undo')}
          </Button>
        </div>
      )}
      {list.isPending ? (
        <Spinner />
      ) : list.isError ? (
        <p role="alert">{list.error.message}</p>
      ) : !data || data.groups.length === 0 ? (
        data?.lastCheck && (
          <p className="rs-muted">{t('No available updates in the saved inventory.')}</p>
        )
      ) : (
        (() => {
          const outdatedGroups = data.groups.filter((group) => group.state === 'update');
          const editedGroups = data.groups.filter((group) => group.state === 'edited');
          const visible = [
            ...(showAll ? outdatedGroups : outdatedGroups.slice(0, PREVIEW)),
            ...(showEdited ? editedGroups : []),
          ];
          return (
            <>
              <ul className="rs-update-list">
                {visible.map((group) => (
                  <GroupRow
                    key={group.key}
                    group={group}
                    projects={projects}
                    busy={apply.isPending}
                    onApply={(paths) => apply.mutate({ paths })}
                    onDiff={setDiffPath}
                    auto={data.policy.autoKeys.includes(group.key)}
                    onAuto={(enabled) =>
                      autoPolicy.mutate(
                        enabled
                          ? [...data.policy.autoKeys, group.key]
                          : data.policy.autoKeys.filter((key) => key !== group.key),
                      )
                    }
                  />
                ))}
              </ul>
              <div className="rs-list-footer">
                {outdatedGroups.length > PREVIEW && (
                  <Button variant="ghost" onClick={() => setShowAll((value) => !value)}>
                    {showAll
                      ? t('Show fewer')
                      : t('Show all {{count}} with updates', { count: outdatedGroups.length })}
                  </Button>
                )}
                {editedGroups.length > 0 && (
                  <Button variant="ghost" onClick={() => setShowEdited((value) => !value)}>
                    {showEdited
                      ? t('Hide locally edited')
                      : t('{{count}} edited locally', { count: editedGroups.length })}
                  </Button>
                )}
              </div>
            </>
          );
        })()
      )}
      <ModalPresence>
        {confirming && outdated && (
          <Modal
            title={t('Update {{count}} installed copies?', { count: outdated.length })}
            onClose={() => setConfirming(false)}
          >
            <p>
              {t(
                'Each outdated Skill copy is replaced with its latest revision from the same source. Locally edited copies are left alone. You can undo this right after.',
              )}
            </p>
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setConfirming(false)}>
                {t('Cancel')}
              </Button>
              <Button disabled={apply.isPending} onClick={() => apply.mutate({ paths: outdated })}>
                {apply.isPending ? t('Updating…') : t('Update all')}
              </Button>
            </div>
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {diffPath && (
          <DiffView
            path={diffPath}
            onClose={() => setDiffPath(undefined)}
            onApply={(force) => apply.mutate({ paths: [diffPath], force })}
          />
        )}
      </ModalPresence>
    </section>
  );
}
