import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowRight, Plus, RefreshCw, Zap } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Project } from '../../src/core/model';
import { formatDate, shortPath } from '../api';
import type { ShellProps } from '../app/CatalogPage';
import { call } from '../app/client';
import { Button, Modal, Notice, Spinner } from '../components';
import { requestDiscard, useDraftGuard } from '../drafts';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import type { PageProps } from '../main';
import { ProjectStamp } from '../ProjectIdentity';
import { ProjectDirectory } from './ProjectDirectory';
import { ProjectFileBrowser } from './ProjectFileBrowser';
import { ProjectMaintenance } from './ProjectMaintenance';

export function Projects(props: ShellProps): ReactNode {
  const { state, navigate } = props;
  const [selectedId, setSelectedId] = useState<string>();
  const selected = state.projects.find((project) => project.id === selectedId);
  const counts = useQuery({
    queryKey: ['project-counts'],
    queryFn: ({ signal }) => call('GET /api/v2/project-counts', undefined, { signal }),
    enabled: state.projects.length > 0,
  });
  const inventory = useQuery({
    queryKey: ['project-inventory', selectedId],
    queryFn: ({ signal }) =>
      call('GET /api/v2/projects/:id/inventory', undefined, {
        params: { id: selectedId! },
        signal,
      }),
    enabled: Boolean(selected),
  });
  const scan = useMutation({
    mutationFn: () => call('POST /api/v2/scan'),
    onSuccess: ({ started }) => {
      if (started) props.notify(t('Scan started'));
      return props.refresh();
    },
    onError: (error) => props.notify(error.message, true),
  });
  const scanning = scan.isPending || state.scan.state === 'running';
  return (
    <>
      <header className="project-page-head">
        <h1>{t('Your projects')}</h1>
        <div className="project-page-actions">
          {!!state.projects.length && (
            <Button
              variant="ghost"
              className="project-scan"
              aria-label={scanning ? t('Scanning your folders…') : t('Scan this machine')}
              title={t('Scan this machine')}
              disabled={scanning}
              onClick={() => scan.mutate()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>{t('Scan')}</span>
            </Button>
          )}
          <Button onClick={() => navigate('setup', '')}>
            <Plus size={16} />
            {t('Set up a project')}
          </Button>
        </div>
      </header>
      {counts.isError && (
        <Notice>
          <p role="alert">{counts.error.message}</p>
          <Button onClick={() => void counts.refetch()}>{t('Try again')}</Button>
        </Notice>
      )}
      <ProjectDirectory
        projects={state.projects}
        counts={counts.data}
        approved={new Set(state.approvals?.filter((item) => item.enabled).map((item) => item.id))}
        onInspect={setSelectedId}
        onBrowseAssets={(path) => navigate('library', path)}
        onSetup={(path) => navigate('setup', path)}
        onScan={() => scan.mutate()}
        scanning={scanning}
      />
      <ModalPresence>
        {selected && (
          <Modal
            title={selected.name}
            leading={<ProjectStamp stacks={selected.stacks} small />}
            subtitle={shortPath(selected.path)}
            onClose={() => requestDiscard(() => setSelectedId(undefined))}
            wide
            className="project-inspector"
          >
            {inventory.data ? (
              <ProjectDetail
                key={selected.id}
                {...props}
                state={{ ...state, ...inventory.data }}
                project={inventory.data.project}
              />
            ) : inventory.isError ? (
              <>
                <p role="alert">{inventory.error.message}</p>
                <Button onClick={() => void inventory.refetch()}>{t('Try again')}</Button>
              </>
            ) : (
              <Spinner text={t('Loading…')} />
            )}
          </Modal>
        )}
      </ModalPresence>
    </>
  );
}

function ProjectDetail({
  state,
  project,
  navigate,
  notify,
  refresh,
}: PageProps & { project: Project }): ReactNode {
  const [view, setView] = useState<'overview' | 'files'>('overview');
  const [automationBusy, setAutomationBusy] = useState(false);
  const [name, setName] = useState(project.name);
  const [stacks, setStacks] = useState(project.stacks.join(', '));
  const [savedClassification, setSavedClassification] = useState({
    name: project.name,
    stacks: project.stacks.join(', '),
  });
  const classificationChanged =
    name !== savedClassification.name || stacks !== savedClassification.stacks;
  useDraftGuard(classificationChanged, t('Project details'));
  const approved = state.approvals?.find((value) => value.id === project.id)?.enabled || false;
  const scanProject = useMutation({
    mutationFn: () => call('POST /api/v2/project-scan', { projectPath: project.path }),
    onSuccess: async (result) => {
      await refresh();
      notify(
        t('Scanned {{name}} · {{skills}} Skills, {{mcps}} MCPs', {
          name: project.name,
          skills: result.skills,
          mcps: result.mcps,
        }),
      );
    },
    onError: (error) => notify(error.message, true),
  });
  const scanningProject = scanProject.isPending || state.scan.state === 'running';
  const saveClassification = useMutation({
    mutationFn: (value: { name: string; stacks: string }) =>
      call(
        'PATCH /api/v2/projects/:id',
        {
          name: value.name,
          stacks: value.stacks
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean),
        },
        { params: { id: project.id } },
      ),
    onSuccess: async (_, value) => {
      await refresh();
      setSavedClassification(value);
      notify(t('Project classification saved'));
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <>
      <div className="project-inspector-nav">
        <nav className="tabs compact" aria-label={t('Project details')}>
          <button
            type="button"
            aria-pressed={view === 'overview'}
            className={view === 'overview' ? 'active' : ''}
            onClick={() => setView('overview')}
          >
            {t('Overview')}
          </button>
          <button
            type="button"
            aria-pressed={view === 'files'}
            className={view === 'files' ? 'active' : ''}
            onClick={() => setView('files')}
          >
            {t('Files')}
          </button>
        </nav>
        <div className="button-row">
          <Button variant="ghost" disabled={scanningProject} onClick={() => scanProject.mutate()}>
            <RefreshCw size={14} className={scanProject.isPending ? 'rs-spin' : undefined} />
            {t(scanProject.isPending ? 'Scanning…' : 'Scan project')}
          </Button>
          {view === 'files' && (
            <Button variant="secondary" onClick={() => navigate('setup', project.path)}>
              {t('Set up this project')}
              <ArrowRight size={14} />
            </Button>
          )}
        </div>
      </div>
      <div className="project-inspector-files" hidden={view !== 'files'}>
        <ProjectFileBrowser {...{ state, project, refresh, notify, navigate }} />
      </div>
      <div className="project-inspector-overview" hidden={view !== 'overview'}>
        <ProjectMaintenance
          {...{ project, state, refresh, notify }}
          onPrepare={() => navigate('setup', project.path)}
        />
        <details className="project-classification">
          <summary>{t('Project name & stack')}</summary>
          {project.discovery === 'configuration' && (
            <Notice>
              {t(
                'Referenced by a user-level project MCP configuration. Project source files have not been scanned.',
              )}
            </Notice>
          )}
          <form
            className="editor-form"
            onSubmit={(event) => {
              event.preventDefault();
              saveClassification.mutate({ name, stacks });
            }}
          >
            <label>
              {t('Display name')}
              <input
                name="name"
                autoComplete="off"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              {t('Stack tags')}
              <input
                name="stacks"
                autoComplete="off"
                spellCheck={false}
                value={stacks}
                onChange={(event) => setStacks(event.target.value)}
              />
            </label>
            <Button
              type="submit"
              variant="secondary"
              disabled={!classificationChanged || saveClassification.isPending}
            >
              {t(saveClassification.isPending ? 'Saving…' : 'Save classification')}
            </Button>
          </form>
          {!!project.workspaces?.length && (
            <div className="workspace-list">
              <p className="eyebrow">{t('WORKSPACES')}</p>
              {project.workspaces.map((workspace) => (
                <p key={workspace.path}>
                  <code>{workspace.path}</code>
                  <span className="muted"> · {workspace.stacks.join(', ')}</span>
                </p>
              ))}
            </div>
          )}
        </details>
        <div className="automation-box">
          <Zap size={20} />
          <h3>{t('Automatic additions')}</h3>
          <p>
            {t(
              'When dependencies change, add only snapshots you have explicitly approved. The project needs an applied kit first.',
            )}
          </p>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={automationBusy}
              checked={approved}
              onChange={(event) => {
                setAutomationBusy(true);
                void call(
                  'PUT /api/v2/automation/:id',
                  { enabled: event.target.checked },
                  { params: { id: project.id } },
                )
                  .then(refresh)
                  .then(() => notify(t('Project automation preference saved')))
                  .catch((error) => notify(error.message, true))
                  .finally(() => setAutomationBusy(false));
              }}
            />
            {t('Allow trusted automatic additions')}
          </label>
          <small>
            {t('Active while the local workbench is running. Watcher errors appear in Activity.')}
          </small>
        </div>
        <p className="field-help">
          {t('Detected ')}
          {formatDate(project.detectedAt)}
        </p>
      </div>
    </>
  );
}
