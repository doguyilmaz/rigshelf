import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCheck, FolderPlus, Link2, MessageSquare, RefreshCw } from 'lucide-react';
import { Fragment, lazy, type ReactNode, Suspense, useState } from 'react';
import type { AssetSummary } from '../../src/services/asset-model';
import { formatDate, shortPath } from '../api';
import { CatalogPage, type ShellProps } from '../app/CatalogPage';
import { call, invalidateCatalog } from '../app/client';
import { CurrentProjectBanner } from '../CurrentProjectBanner';
import { Button, Modal, Spinner } from '../components';
import { getLocale, t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import { AssetActionDialogs, useAssetActions } from './AssetActionDialogs';
import { AssetCopies } from './AssetCopies';
import { AssetRow, kindLabels, kindNames } from './AssetRow';
import { HealthPanel } from './HealthPanel';
import { UpdatesPanel } from './UpdatesPanel';

const EntryDetail = lazy(() =>
  import('./EntryDetail').then((module) => ({ default: module.EntryDetail })),
);
const DocumentPanel = lazy(() =>
  import('./DocumentPanel').then((module) => ({ default: module.DocumentPanel })),
);
const AddFromLink = lazy(() =>
  import('./AddFromLink').then((module) => ({ default: module.AddFromLink })),
);
const AddToLibrary = lazy(() =>
  import('./Library').then((module) => ({ default: module.AddToLibrary })),
);

const RuleEditor = lazy(() =>
  import('./Directives').then((module) => ({ default: module.RuleEditor })),
);

const PREVIEW = 6;

function Welcome({
  scanning,
  onScan,
  onLink,
  onSetup,
}: {
  scanning: boolean;
  onScan: () => void;
  onLink: () => void;
  onSetup: () => void;
}): ReactNode {
  return (
    <section className="rs-welcome" aria-labelledby="rs-welcome-title">
      <h2 id="rs-welcome-title">{t('Start here')}</h2>
      <p>
        {t(
          'Rigshelf keeps the Skills, MCP servers, Plugins and instructions your AI agents use in one Library, and installs the right ones in each project.',
        )}
      </p>
      <ol>
        <li>
          <strong>{t('Find what you already have')}</strong>
          <span>
            {t(
              'Reads your projects and agent folders and lists what is installed. Nothing is changed.',
            )}
          </span>
          <Button onClick={onScan} disabled={scanning}>
            <RefreshCw size={15} />
            {t('Scan this machine')}
          </Button>
        </li>
        <li>
          <strong>{t('Add something new')}</strong>
          <span>{t('Paste a GitHub or skills.sh link to save it in your Library.')}</span>
          <Button variant="secondary" onClick={onLink}>
            <Link2 size={15} />
            {t('Add from a link')}
          </Button>
        </li>
        <li>
          <strong>{t('Set up a project')}</strong>
          <span>
            {t(
              'Pick a folder and choose what its agents get. You review every file change before it is written.',
            )}
          </span>
          <Button variant="secondary" onClick={onSetup}>
            <FolderPlus size={15} />
            {t('Set up a project')}
          </Button>
        </li>
      </ol>
    </section>
  );
}

const kindRank = Object.keys(kindNames) as AssetSummary['kind'][];

function Section({
  title,
  note,
  items,
  projects,
  onOpen,
  total,
}: {
  title: string;
  /** One line on what this list is and what, if anything, to do about it. */
  note: string;
  total: number;
  items: readonly AssetSummary[];
  projects: ShellProps['state']['projects'];
  onOpen: (asset: AssetSummary) => void;
}): ReactNode {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const ordered = [...items].sort(
    (left, right) => kindRank.indexOf(left.kind) - kindRank.indexOf(right.kind),
  );
  const perKind = new Map<AssetSummary['kind'], number>();
  for (const item of items) perKind.set(item.kind, (perKind.get(item.kind) ?? 0) + 1);
  return (
    <section className="rs-inbox-section">
      <h2>
        {title} <small>{total}</small>
      </h2>
      <p className="rs-section-note">
        {note}
        {items.length === total && perKind.size > 1 && (
          <>
            {' '}
            {[...perKind]
              .sort(([left], [right]) => kindRank.indexOf(left) - kindRank.indexOf(right))
              .map(([kind, count]) => `${count.toLocaleString(getLocale())} ${t(kindLabels[kind])}`)
              .join(', ')}
            .
          </>
        )}
      </p>
      <ul className="rs-asset-list">
        {(all ? ordered : ordered.slice(0, PREVIEW)).map((asset) => (
          <AssetRow key={asset.id} asset={asset} projects={projects} onOpen={() => onOpen(asset)} />
        ))}
      </ul>
      {items.length > PREVIEW && (
        <Button variant="ghost" onClick={() => setAll(!all)}>
          {all ? t('Show fewer') : t('Show all {{count}}', { count: items.length })}
        </Button>
      )}
      {all && items.length < total && (
        <p className="rs-muted">
          {t('Showing {{count}} of {{total}}', { count: items.length, total })}
        </p>
      )}
    </section>
  );
}

export function Inbox(props: ShellProps): ReactNode {
  const { state, notify, navigate, refresh } = props;
  const [family, setFamily] = useState<AssetSummary>();
  const DetailPresence = family ? Fragment : ModalPresence;
  const actions = useAssetActions();
  const [open, setOpen] = useState<AssetSummary>();
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [allRemoved, setAllRemoved] = useState(false);
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => call('GET /api/v2/inbox') });
  const reports = useQuery({
    queryKey: ['reports'],
    queryFn: () => call('GET /api/v2/reports'),
    refetchInterval: 30_000,
  });
  const projectName = (id?: string) => state.projects.find((project) => project.id === id)?.name;
  const seen = useMutation({
    mutationFn: () => call('POST /api/v2/inbox/seen'),
    onSuccess: () => invalidateCatalog(),
    onError: (error) => notify(error.message, true),
  });
  const scan = async () => {
    try {
      await call('POST /api/v2/scan');
      notify(t('Scanning your projects and agent folders…'));
      await refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : t('Scan failed'), true);
    }
  };
  const inspect = (item: AssetSummary) => (item.familyId ? setFamily(item) : setOpen(item));
  const openRule = open?.ruleId ? state.rules.find((rule) => rule.id === open.ruleId) : undefined;
  const data = inbox.data;
  const total = data ? data.counts.added + data.counts.changed + data.counts.removed : 0;
  const firstRun = !state.lastScan && !state.projects.length && inbox.isSuccess && total === 0;
  return (
    <div className="rs-page rs-inbox">
      <header className="rs-page-head">
        <div>
          <h1>{t('Inbox')}</h1>
          <p>
            {data && !firstRun
              ? t('Changes since {{date}}', { date: formatDate(data.since) })
              : t('What changed across your projects and agent folders.')}
          </p>
        </div>
        {!firstRun && (
          <div className="rs-head-actions">
            <Button
              variant="secondary"
              disabled={!total || seen.isPending}
              onClick={() => seen.mutate()}
            >
              <CheckCheck size={15} /> {t('Mark all as seen')}
            </Button>
          </div>
        )}
      </header>
      <CurrentProjectBanner {...props} />
      {firstRun && (
        <Welcome
          scanning={state.scan.state === 'running'}
          onScan={() => void scan()}
          onLink={() => setLinking(true)}
          onSetup={() => navigate('setup')}
        />
      )}
      {!firstRun && (
        <div className="rs-quick-actions">
          <Button variant="secondary" onClick={() => setLinking(true)}>
            <Link2 size={15} />
            {t('Add from a link')}
          </Button>
          <Button
            variant="secondary"
            title={
              state.lastScan
                ? t('Last scan {{date}}', {
                    date: formatDate(state.lastScan.completedAt),
                  })
                : undefined
            }
            onClick={() => void scan()}
            disabled={state.scan.state === 'running'}
          >
            <RefreshCw size={15} />
            {t('Scan this machine')}
          </Button>
          <Button variant="ghost" onClick={() => navigate('setup')}>
            <FolderPlus size={15} />
            {t('Set up a project')}
          </Button>
          <Button variant="ghost" onClick={() => navigate('assistant')}>
            <MessageSquare size={15} />
            {t('Ask the assistant')}
          </Button>
        </div>
      )}
      {(state.recoveries?.length ?? 0) > 0 && (
        <div className="rs-attention" role="alert">
          <strong>{t('An earlier project write was interrupted.')}</strong>
          <Button variant="secondary" onClick={() => navigate('activity')}>
            {t('Review recovery')}
          </Button>
        </div>
      )}
      {!firstRun && <UpdatesPanel projects={state.projects} notify={notify} />}
      {(reports.data?.length ?? 0) > 0 && (
        <section className="rs-inbox-section">
          <h2>
            {t('Reported by your agents')} <small>{reports.data?.length}</small>
          </h2>
          <ul className="rs-report-list">
            {reports.data?.slice(0, 8).map((report) => (
              <li key={report.id}>
                <span className="rs-report-action" data-action={report.action}>
                  {t(report.action)}
                </span>
                <span className="rs-report-what">
                  <strong>{report.name ?? shortPath(report.path)}</strong>
                  <small>
                    {[projectName(report.projectId), report.agent, report.note]
                      .filter(Boolean)
                      .join(', ')}
                  </small>
                </span>
                <time dateTime={report.createdAt}>{formatDate(report.createdAt)}</time>
              </li>
            ))}
          </ul>
        </section>
      )}
      {inbox.isPending ? (
        <Spinner text={t('Checking for changes…')} />
      ) : inbox.isError ? (
        <div className="rs-empty" role="alert">
          <p>{inbox.error.message}</p>
          <Button variant="secondary" onClick={() => void inbox.refetch()}>
            {t('Try again')}
          </Button>
        </div>
      ) : firstRun ? null : !data || total === 0 ? (
        <div className="rs-empty rs-caught-up">
          <p>{t('Nothing new since your last visit.')}</p>
        </div>
      ) : (
        <>
          <Section
            title={t('New on this machine')}
            note={t('Found by the last scan. Nothing in your projects was changed.')}
            items={data.added}
            total={data.counts.added}
            projects={state.projects}
            onOpen={inspect}
          />
          <Section
            title={t('Changed on this machine')}
            note={t('Edited or replaced since you last looked.')}
            items={data.changed}
            total={data.counts.changed}
            projects={state.projects}
            onOpen={inspect}
          />
          {data.removed.length > 0 && (
            <section className="rs-inbox-section">
              <h2>
                {t('No longer found')} <small>{data.counts.removed}</small>
              </h2>
              <ul className="rs-plain-list">
                {(allRemoved ? data.removed : data.removed.slice(0, PREVIEW)).map((item) => (
                  <li key={item.id}>
                    {item.name} <small>{t(kindNames[item.kind])}</small>
                  </li>
                ))}
              </ul>
              {data.removed.length > PREVIEW && (
                <Button variant="ghost" onClick={() => setAllRemoved(!allRemoved)}>
                  {allRemoved
                    ? t('Show fewer')
                    : t('Show all {{count}}', { count: data.removed.length })}
                </Button>
              )}
            </section>
          )}
        </>
      )}
      <HealthPanel projects={state.projects} />
      {family && !open && !actions.installing && !actions.kitting && (
        <AssetCopies
          family={family}
          criteria={{ bundled: 'true', archived: 'true' }}
          projects={state.projects}
          onClose={() => setFamily(undefined)}
          onOpen={setOpen}
        />
      )}
      <DetailPresence>
        {openRule && (
          <Modal title={openRule.name} wide onClose={() => setOpen(undefined)}>
            <Suspense fallback={<Spinner />}>
              <RuleEditor {...props} rule={openRule} onRemove={() => setOpen(undefined)} />
            </Suspense>
          </Modal>
        )}
      </DetailPresence>
      <DetailPresence>
        {open?.entryId && (
          <Suspense fallback={null}>
            <CatalogPage shell={props}>
              {(full) => (
                <EntryDetail
                  {...full}
                  id={open.entryId!}
                  onClose={() => setOpen(undefined)}
                  onInstall={(entryId, flagged) => {
                    actions.install({ ...open, entryId, flagged });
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
            <DocumentPanel asset={open} notify={notify} onClose={() => setOpen(undefined)} />
          </Suspense>
        )}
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
                    navigate('sources');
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
