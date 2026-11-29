import { useMutation, useQuery } from '@tanstack/react-query';
import { hunks as diffHunks, lines as diffLines } from 'effect/TextDiff';
import { Check, FilePen, FilePlus2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Project } from '../../src/core/model';
import type { AssetSummary } from '../../src/services/asset-model';
import { invalidateCatalog, v2 } from '../app/client';
import { Button, Modal } from '../components';
import { t } from '../i18n';
import { ModalPresence } from '../ModalPresence';
import { kindNames } from '../pages/AssetRow';
import { Select } from '../Select';

export function EditProposal({
  target,
  content,
  notify,
}: {
  target: string;
  content: string;
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const [reviewing, setReviewing] = useState(false);
  const asset = useQuery({
    queryKey: ['asset', target],
    queryFn: () => v2<AssetSummary>('asset', { id: target }),
    retry: false,
  });
  const current = useQuery({
    queryKey: ['ai-current', target],
    queryFn: () => v2<{ content: string; editable: boolean }>('ai/current', { id: target }),
    enabled: reviewing,
    retry: false,
  });
  const apply = useMutation({
    mutationFn: () => v2('ai/apply', {}, { method: 'POST', body: { target, content } }),
    onSuccess: async () => {
      setReviewing(false);
      notify('Saved. The previous version is kept as a backup where possible.');
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <div className="rs-proposal">
      <FilePen size={16} aria-hidden />
      <div>
        <strong>
          {asset.data ? t('Edit {{name}}', { name: asset.data.name }) : t('Proposed edit')}
        </strong>
        <small>
          {asset.isError
            ? t('The target is not in your library; this edit cannot be applied.')
            : asset.data
              ? `${t(kindNames[asset.data.kind])}, ${asset.data.path ?? asset.data.source?.name ?? ''}`
              : t('Loading…')}
        </small>
      </div>
      {apply.isSuccess ? (
        <span className="rs-done">
          <Check size={15} /> {t('Applied')}
        </span>
      ) : (
        <Button variant="secondary" disabled={!asset.data} onClick={() => setReviewing(true)}>
          {t('Review')}
        </Button>
      )}
      <ModalPresence>
        {reviewing && asset.data && (
          <Modal
            title={t('Apply this edit?')}
            subtitle={asset.data.name}
            wide
            onClose={() => setReviewing(false)}
          >
            {current.isPending ? (
              <p className="rs-muted">{t('Loading…')}</p>
            ) : current.isError ? (
              <p role="alert">{current.error.message}</p>
            ) : (
              <>
                {!current.data.editable && (
                  <p className="rs-chat-error" role="alert">
                    {t(
                      'This kind of file is not edited by the Assistant. Change it yourself in the Library.',
                    )}
                  </p>
                )}
                {content.length < current.data.content.length * 0.6 && (
                  <p className="rs-attention" role="alert">
                    {t(
                      'The proposal is much shorter than the current text. Check that nothing was cut off.',
                    )}
                  </p>
                )}
                <pre className="rs-diff-body">
                  {diffHunks(diffLines(current.data.content, content, { maxEdits: 4000 }), {
                    context: 3,
                  }).map((hunk) => (
                    <span key={`${hunk.beforeStart}-${hunk.afterStart}`} className="rs-hunk">
                      <span className="rs-hunk-head">
                        @@ −{hunk.beforeStart},{hunk.beforeLines} +{hunk.afterStart},
                        {hunk.afterLines} @@
                      </span>
                      {hunk.lines.map((line, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are static and never reorder
                        <span key={`${hunk.beforeStart}-${index}`} data-op={line._tag}>
                          {line._tag === 'Insert' ? '+ ' : line._tag === 'Delete' ? '− ' : '  '}
                          {line.text}
                        </span>
                      ))}
                    </span>
                  ))}
                </pre>
              </>
            )}
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setReviewing(false)}>
                {t('Cancel')}
              </Button>
              <Button
                disabled={apply.isPending || !current.data?.editable}
                onClick={() => apply.mutate()}
              >
                {apply.isPending ? t('Saving…') : t('Apply edit')}
              </Button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </div>
  );
}

const agentChoices = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex / Agents' },
  { id: 'kiro', label: 'Kiro' },
  { id: 'grok', label: 'Grok' },
];

export function CreateProposal({
  proposal,
  projects,
  defaultProject,
  notify,
}: {
  proposal: { name: string; description: string; body: string; tags: string[] };
  projects: Project[];
  defaultProject?: string;
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<'library' | 'global' | 'project'>(
    defaultProject ? 'project' : 'library',
  );
  const [projectId, setProjectId] = useState(defaultProject ?? projects[0]?.id ?? '');
  const [agents, setAgents] = useState<string[]>(['claude', 'codex']);
  const [shelf, setShelf] = useState('auto');
  const shelves = useQuery({
    queryKey: ['shelves'],
    queryFn: () => v2<{ id: string; label: string }[]>('shelves'),
    staleTime: Infinity,
  });
  const create = useMutation({
    mutationFn: () =>
      v2<{ entryId: string; installed: string[] }>(
        'ai/create-skill',
        {},
        {
          method: 'POST',
          body: {
            ...proposal,
            tags: shelf === 'auto' ? proposal.tags : [...proposal.tags, `shelf:${shelf}`],
            install:
              scope === 'library'
                ? undefined
                : { scope, projectId: scope === 'project' ? projectId : undefined, agents },
          },
        },
      ),
    onSuccess: async (result) => {
      setOpen(false);
      notify(
        result.installed.length
          ? t('Saved {{name}} and installed it in {{count}} folders.', {
              name: proposal.name,
              count: result.installed.length,
            })
          : t('Saved {{name}} to your library.', { name: proposal.name }),
      );
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <div className="rs-proposal">
      <FilePlus2 size={16} aria-hidden />
      <div>
        <strong>{t('New Skill: {{name}}', { name: proposal.name })}</strong>
        <small>{proposal.description}</small>
      </div>
      {create.isSuccess ? (
        <span className="rs-done">
          <Check size={15} /> {t('Saved')}
        </span>
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t('Review and save')}
        </Button>
      )}
      <ModalPresence>
        {open && (
          <Modal
            title={t('Save {{name}}', { name: proposal.name })}
            subtitle={proposal.description}
            wide
            onClose={() => setOpen(false)}
          >
            <pre className="rs-proposal-body">{proposal.body}</pre>
            <Select
              label={t('Category')}
              value={shelf}
              onValueChange={setShelf}
              options={[
                { value: 'auto', label: t('Detect from its text') },
                ...(shelves.data ?? []).map((item) => ({ value: item.id, label: t(item.label) })),
              ]}
            />
            <fieldset className="rs-scope">
              <legend>{t('Where should it go?')}</legend>
              {(['library', 'global', 'project'] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="scope"
                    checked={scope === value}
                    onChange={() => setScope(value)}
                  />
                  {t(
                    value === 'library'
                      ? 'Library only'
                      : value === 'global'
                        ? 'Every project (global)'
                        : 'One project',
                  )}
                </label>
              ))}
            </fieldset>
            {scope === 'project' && (
              <Select
                label={t('Project')}
                value={projectId}
                searchable
                onValueChange={setProjectId}
                options={projects
                  .map((project) => ({ value: project.id, label: project.name }))
                  .sort((left, right) => left.label.localeCompare(right.label))}
              />
            )}
            {scope !== 'library' && (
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
                    {agent.label}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t('Cancel')}
              </Button>
              <Button
                disabled={create.isPending || (scope !== 'library' && !agents.length)}
                onClick={() => create.mutate()}
              >
                {create.isPending ? t('Saving…') : t('Save Skill')}
              </Button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </div>
  );
}

export function CreateMcpProposal({
  proposal,
  notify,
}: {
  proposal: { name: string; description: string; definition: Record<string, unknown> };
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      v2<{ entryId: string }>('ai/create-mcp', {}, { method: 'POST', body: proposal }),
    onSuccess: async () => {
      setOpen(false);
      notify(t('Saved {{name}} to your library.', { name: proposal.name }));
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <div className="rs-proposal">
      <FilePlus2 size={16} aria-hidden />
      <div>
        <strong>{t('New MCP server: {{name}}', { name: proposal.name })}</strong>
        <small>{proposal.description}</small>
      </div>
      {create.isSuccess ? (
        <span className="rs-done">
          <Check size={15} /> {t('Saved')}
        </span>
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t('Review and save')}
        </Button>
      )}
      <ModalPresence>
        {open && (
          <Modal
            title={t('Save {{name}}', { name: proposal.name })}
            subtitle={proposal.description}
            onClose={() => setOpen(false)}
          >
            <pre className="rs-proposal-body">{JSON.stringify(proposal.definition, null, 2)}</pre>
            <p className="rs-muted">
              {t(
                'Secrets stay as environment references. Add the server to a project from its kit or setup.',
              )}
            </p>
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t('Cancel')}
              </Button>
              <Button disabled={create.isPending} onClick={() => create.mutate()}>
                {create.isPending ? t('Saving…') : t('Save MCP server')}
              </Button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </div>
  );
}

export function CreatePluginProposal({
  proposal,
  projects,
  defaultProject,
  notify,
}: {
  proposal: { name: string; description: string; skills: string[] };
  projects: Project[];
  defaultProject?: string;
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState(defaultProject ?? projects[0]?.id ?? '');
  const create = useMutation({
    mutationFn: () =>
      v2<{ path: string }>(
        'ai/create-plugin',
        {},
        { method: 'POST', body: { ...proposal, projectId } },
      ),
    onSuccess: async (result) => {
      setOpen(false);
      notify(
        t('Created the {{name}} Plugin in {{path}}.', { name: proposal.name, path: result.path }),
      );
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <div className="rs-proposal">
      <FilePlus2 size={16} aria-hidden />
      <div>
        <strong>{t('New Plugin: {{name}}', { name: proposal.name })}</strong>
        <small>{proposal.skills.join(', ')}</small>
      </div>
      {create.isSuccess ? (
        <span className="rs-done">
          <Check size={15} /> {t('Created')}
        </span>
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t('Review and create')}
        </Button>
      )}
      <ModalPresence>
        {open && (
          <Modal
            title={t('Create {{name}}', { name: proposal.name })}
            subtitle={proposal.description}
            onClose={() => setOpen(false)}
          >
            <p className="rs-muted">
              {t(
                'Writes plugins/{{name}} with Claude and Codex manifests and copies of these Skills:',
                {
                  name: proposal.name,
                },
              )}
            </p>
            <ul className="rs-plain-list">
              {proposal.skills.map((skill) => (
                <li key={skill}>{skill}</li>
              ))}
            </ul>
            <Select
              label={t('Project')}
              value={projectId}
              searchable
              onValueChange={setProjectId}
              options={projects
                .map((project) => ({ value: project.id, label: project.name }))
                .sort((left, right) => left.label.localeCompare(right.label))}
            />
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t('Cancel')}
              </Button>
              <Button disabled={create.isPending || !projectId} onClick={() => create.mutate()}>
                {create.isPending ? t('Creating…') : t('Create Plugin')}
              </Button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </div>
  );
}
