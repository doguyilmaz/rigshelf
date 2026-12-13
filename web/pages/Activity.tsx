import { AlertTriangle, ArrowRight, Check, FileCode2, RotateCcw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { PlanView } from '../../src/core/plan-view';
import { formatDate, shortPath } from '../api';
import { call } from '../app/client';
import { Badge, Button, Empty, Modal, Notice, PageHeader, SearchBox } from '../components';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import type { PageProps } from '../main';
import { PlanReview } from './PlanReview';
import { ProjectSuggestions } from './ProjectSuggestions';

const eventTitles: Record<string, string> = {
  'scan.completed': 'Scan finished',
  'scan.failed': 'Scan failed',
  'updates.checked': 'Checked sources for newer versions',
  'updates.applied': 'Updated installed copies',
  'updates.undone': 'Undid an update',
  'source.imported': 'Saved a version from a source',
  'source.added': 'Added a source',
  'source.checked': 'Checked a source',
  'source.edited': 'Edited a source',
  'library.imported': 'Added items found on this machine',
  'skill.installed': 'Installed a Skill',
  'skill.created': 'Created a Skill',
  'skill.revised': 'Saved an edited Skill',
  'mcp.created': 'Created an MCP server',
  'setup.planned': 'Prepared a project setup',
  'setup.failed': 'Project setup failed',
  'project.checked': 'Checked a project',
  'preset.saved': 'Saved a kit',
  'rule.saved': 'Saved a Directive',
  'entry.archived': 'Archived an item',
  'entry.deleted': 'Deleted an item',
  'entry.trusted': 'Approved an item for automation',
  'entry.untrusted': 'Revoked an automation approval',
  'document.saved': 'Saved a file',
  'document.copied': 'Copied a file to a project',
};

/** Consecutive events of one kind read as a single line with a count. */
function runs<T extends { action: string }>(events: readonly T[]): T[][] {
  const grouped: T[][] = [];
  for (const event of events) {
    const last = grouped.at(-1);
    if (last && last[0]!.action === event.action) last.push(event);
    else grouped.push([event]);
  }
  return grouped;
}

export function Activity({ state, refresh, notify, navigate }: PageProps): ReactNode {
  const [plan, setPlan] = useState<PlanView>();
  const [rollback, setRollback] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(12);
  const plans = state.plans
    .filter((plan) =>
      `${plan.projectPath} ${plan.providers.join(' ')} ${plan.status}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const events = state.events.filter((event) =>
    `${event.action} ${event.detail}`.toLowerCase().includes(query.toLowerCase()),
  );
  async function inspect(id: string): Promise<void> {
    try {
      setPlan(await call('GET /api/v2/plans/:id', undefined, { params: { id } }));
    } catch (error) {
      notify((error as Error).message, true);
    }
  }
  async function restore(): Promise<void> {
    if (!rollback) return;
    setBusy(true);
    try {
      await call('POST /api/v2/plans/:id/rollback', undefined, { params: { id: rollback } });
      await refresh();
      setRollback(undefined);
      notify(t('Setup rolled back. Later edits were protected by conflict checks.'));
    } catch (error) {
      notify((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeader
        title={t('Activity')}
        description={t('Setup plans, library changes, and a way back when you need one.')}
      />
      <div className="activity-search">
        <SearchBox
          value={query}
          onChange={(value) => {
            setQuery(value);
            setLimit(12);
          }}
          label={t('Search project history')}
          placeholder={t('Find a project, Agent or event…')}
        />
      </div>
      <ProjectSuggestions {...{ state, navigate, query }} />
      {state.recoveries?.map((recovery) => (
        <div className="recovery-notice" key={recovery.id}>
          <Notice tone="warning">
            {t('Interrupted write · ')}
            {recovery.id}
            {t('. Recovery restores the state before the interruption and refuses later edits.')}
            <div className="button-row">
              <Button variant="secondary" onClick={() => void inspect(recovery.id)}>
                {t('Inspect plan')}
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void call('POST /api/v2/plans/:id/recover', undefined, {
                    params: { id: recovery.id },
                  })
                    .then(refresh)
                    .then(() => notify('Interrupted operation recovered.'))
                    .catch((error) => notify(error.message, true))
                    .finally(() => setBusy(false));
                }}
              >
                {t('Recover interrupted write')}
              </Button>
            </div>
          </Notice>
        </div>
      ))}
      {plans.length > 0 && (
        <section className="activity-plans">
          <div className="section-caption">
            <span>{t('PROJECT SETUP PLANS')}</span>
            <span>
              {plans.length}
              {t(' saved locally')}
            </span>
          </div>
          {plans.slice(0, limit).map((value) => (
            <div key={value.id}>
              <span className="entry-icon">
                <FileCode2 size={18} />
              </span>
              <div>
                <strong>{shortPath(value.projectPath)}</strong>
                <span>
                  {value.fileCount}
                  {t(' file changes · ')}
                  {formatDate(value.createdAt)}
                </span>
              </div>
              <Badge tone={value.status === 'applied' ? 'green' : 'neutral'}>
                {t(value.status)}
              </Badge>
              <Button variant="ghost" onClick={() => void inspect(value.id)}>
                {t('Inspect ')}
                <ArrowRight size={13} />
              </Button>
              {value.status === 'applied' && (
                <Button variant="ghost" onClick={() => setRollback(value.id)}>
                  <RotateCcw size={13} />
                  {t('Roll back')}
                </Button>
              )}
            </div>
          ))}
          {plans.length > limit && (
            <Button variant="secondary" onClick={() => setLimit((current) => current + 12)}>
              {t('Show older plans')}
            </Button>
          )}
        </section>
      )}
      <div className="section-caption activity-label">
        <span>{t('Recent activity')}</span>
        <span>{t('Last 100 events · this machine')}</span>
      </div>
      {events.length ? (
        <div className="timeline">
          {runs(events).map((run) => (
            <div key={run[0]!.id}>
              <span className="timeline-marker">
                {/failed|unavailable/.test(run[0]!.action) ||
                /\b[1-9]\d* (failed|could not be checked)$/.test(run[0]!.detail) ? (
                  <AlertTriangle size={12} />
                ) : (
                  <Check size={12} />
                )}
              </span>
              <div>
                <strong>
                  {eventTitles[run[0]!.action]
                    ? t(eventTitles[run[0]!.action]!)
                    : run[0]!.action.replaceAll('.', ' / ')}
                  {run.length > 1 && <small> ×{run.length}</small>}
                </strong>
                {run.length === 1 ? (
                  <p>{shortPath(run[0]!.detail)}</p>
                ) : (
                  <details>
                    <summary>{t('Show all {{count}}', { count: run.length })}</summary>
                    {run.map((event) => (
                      <p key={event.id}>{shortPath(event.detail)}</p>
                    ))}
                  </details>
                )}
              </div>
              <time>{formatDate(run[0]!.createdAt)}</time>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          title={t(query ? 'No events match this search.' : 'A fresh start.')}
          text={t(
            query
              ? 'Try a project name, folder, Agent or event.'
              : 'Your first scan or project setup will appear here.',
          )}
        />
      )}
      <ModalPresence>
        {plan && (
          <PlanReview
            plan={plan}
            onClose={() => setPlan(undefined)}
            onApplied={() => void refresh()}
            notify={notify}
            state={state}
            navigate={navigate}
          />
        )}
      </ModalPresence>
      <ModalPresence>
        {rollback && (
          <Modal
            title={t('Restore the previous setup?')}
            subtitle={t(
              'Files must still match the applied plan. Later edits will cause a conflict instead of being overwritten.',
            )}
            onClose={() => setRollback(undefined)}
          >
            <Notice>
              {t(
                'Existing files are restored from the private plan preimages. Files created by this plan are removed. Empty directories may remain.',
              )}
            </Notice>
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setRollback(undefined)}>
                {t('Keep current setup')}
              </Button>
              <Button variant="danger" disabled={busy} onClick={() => void restore()}>
                {t('Roll back setup ')}
                <RotateCcw size={15} />
              </Button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </>
  );
}
