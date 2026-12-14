import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { AssetSummary } from '../../src/services/asset-model';
import type { InstallResult } from '../../src/services/Installer';
import { shortPath } from '../api';
import { call, invalidateCatalog } from '../app/client';
import { ClientMark } from '../ClientMark';
import { Button, Modal } from '../components';
import { t } from '../i18n';
import { Select } from '../Select';

const agentChoices = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex, OpenCode, Antigravity (.agents)' },
  { id: 'kiro', label: 'Kiro' },
  { id: 'grok', label: 'Grok' },
];

export function InstallDialog({
  asset,
  projects,
  onClose,
  notify,
  defaultProviders = [],
}: {
  asset: AssetSummary;
  projects: ProjectSummary[];
  onClose: () => void;
  notify: (text: string, error?: boolean) => void;
  defaultProviders?: string[];
}): ReactNode {
  const [scope, setScope] = useState<'project' | 'global'>('project');
  const [projectId, setProjectId] = useState(asset.projectIds[0] ?? projects[0]?.id ?? '');
  const targetProject = projects.find((project) => project.id === projectId);
  const [agents, setAgents] = useState<string[]>(() => {
    const mapped = [
      ...new Set(
        defaultProviders.map((provider) =>
          ['opencode', 'antigravity'].includes(provider) ? 'codex' : provider,
        ),
      ),
    ].filter((provider) => agentChoices.some((choice) => choice.id === provider));
    return mapped.length ? mapped : ['claude', 'codex'];
  });
  const [result, setResult] = useState<InstallResult>();
  const [reviewed, setReviewed] = useState(!asset.flagged);
  const install = useMutation({
    mutationFn: (overwrite: boolean) =>
      call('POST /api/v2/install/skill', {
        entryId: asset.entryId ?? '',
        target: { scope, projectId: scope === 'project' ? projectId : undefined, agents },
        overwrite,
      }),
    onSuccess: async (value) => {
      setResult(value);
      await invalidateCatalog();
      if (!value.conflicts.length) {
        notify(
          value.written.length
            ? value.written.length === 1
              ? t('Installed {{name}} in 1 folder.', { name: asset.name })
              : t('Installed {{name}} in {{count}} folders.', {
                  name: asset.name,
                  count: value.written.length,
                })
            : t('{{name}} is already installed there.', { name: asset.name }),
        );
        onClose();
      }
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <Modal
      title={t('Install {{name}}', { name: asset.name })}
      subtitle={asset.description}
      onClose={onClose}
    >
      <fieldset className="rs-scope">
        <legend>{t('Where')}</legend>
        <label>
          <input type="radio" checked={scope === 'project'} onChange={() => setScope('project')} />
          {t('One project')}
        </label>
        <label>
          <input type="radio" checked={scope === 'global'} onChange={() => setScope('global')} />
          {t('Global, in your agent’s user folder')}
        </label>
      </fieldset>
      {scope === 'project' && (
        <Select
          label={t('Project')}
          value={projectId}
          searchable
          onValueChange={setProjectId}
          options={projects
            .map((project) => ({
              value: project.id,
              label: project.name,
              detail: shortPath(project.path),
            }))
            .sort((left, right) => left.label.localeCompare(right.label))}
        />
      )}
      {scope === 'project' && targetProject && (
        <small className="rs-muted rs-target-path">{shortPath(targetProject.path)}</small>
      )}
      <fieldset className="rs-scope">
        <legend>{t('Agents')}</legend>
        {agentChoices.map((agent) => (
          <label key={agent.id}>
            <input
              type="checkbox"
              checked={agents.includes(agent.id)}
              onChange={(event) =>
                setAgents((current) =>
                  event.target.checked
                    ? [...current, agent.id]
                    : current.filter((value) => value !== agent.id),
                )
              }
            />
            {agent.id === 'codex' ? (
              <span className="rs-shared-agent-marks">
                <ClientMark id="codex" />
                <ClientMark id="opencode" />
                <ClientMark id="antigravity" />
              </span>
            ) : (
              <ClientMark id={agent.id} />
            )}
            <span>{agent.label}</span>
          </label>
        ))}
      </fieldset>
      {asset.flagged && (
        <div className="rs-attention rs-install-review">
          <span>
            {t(
              'Read these review findings before you use this. They are heuristic flags, not a security verdict.',
            )}
          </span>
          <label className="rs-check">
            <input
              type="checkbox"
              checked={reviewed}
              onChange={(event) => setReviewed(event.target.checked)}
            />
            {t('I read the review findings for this item.')}
          </label>
        </div>
      )}
      {result?.conflicts.length ? (
        <div className="rs-attention" role="alert">
          <span>
            {result.conflicts.length === 1
              ? t('A different copy already exists in 1 folder. Replace it?')
              : t('A different copy already exists in {{count}} folders. Replace it?', {
                  count: result.conflicts.length,
                })}
          </span>
          <Button
            variant="secondary"
            disabled={install.isPending || !reviewed}
            onClick={() => install.mutate(true)}
          >
            {t('Replace')}
          </Button>
        </div>
      ) : null}
      <div className="modal-actions">
        <Button variant="secondary" onClick={onClose}>
          {t('Cancel')}
        </Button>
        <Button
          disabled={
            install.isPending || !reviewed || !agents.length || (scope === 'project' && !projectId)
          }
          onClick={() => install.mutate(false)}
        >
          {install.isPending ? t('Installing…') : t('Install')}
        </Button>
      </div>
    </Modal>
  );
}

export function CopyToProjectDialog({
  asset,
  projects,
  onClose,
  notify,
}: {
  asset: AssetSummary;
  projects: ProjectSummary[];
  onClose: () => void;
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const [projectId, setProjectId] = useState(
    projects.find((project) => !asset.projectIds.includes(project.id))?.id ?? projects[0]?.id ?? '',
  );
  const targetProject = projects.find((project) => project.id === projectId);
  const [overwrite, setOverwrite] = useState(false);
  const copy = useMutation({
    mutationFn: () => call('POST /api/v2/document/copy', { id: asset.id, projectId, overwrite }),
    onSuccess: async (result) => {
      notify(t('Copied to {{path}}.', { path: result.path }));
      await invalidateCatalog();
      onClose();
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <Modal
      title={t('Copy {{name}} to a project', { name: asset.name })}
      subtitle={asset.path}
      onClose={onClose}
    >
      <Select
        label={t('Project')}
        value={projectId}
        searchable
        onValueChange={setProjectId}
        options={projects
          .map((project) => ({
            value: project.id,
            label: project.name,
            detail: shortPath(project.path),
          }))
          .sort((left, right) => left.label.localeCompare(right.label))}
      />
      {targetProject && (
        <small className="rs-muted rs-target-path">{shortPath(targetProject.path)}</small>
      )}
      <label className="rs-check rs-copy-overwrite">
        <input
          type="checkbox"
          checked={overwrite}
          onChange={(event) => setOverwrite(event.target.checked)}
        />
        {t('Replace the file if the project already has a different one')}
      </label>
      <div className="modal-actions">
        <Button variant="secondary" onClick={onClose}>
          {t('Cancel')}
        </Button>
        <Button disabled={copy.isPending || !projectId} onClick={() => copy.mutate()}>
          {copy.isPending ? t('Copying…') : t('Copy')}
        </Button>
      </div>
    </Modal>
  );
}
