import { ArrowRight, FileCode2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { slug } from '../../src/core/names';
import type { FilePreview, PlanView } from '../../src/core/plan-view';
import { shortPath } from '../api';
import { call } from '../app/client';
import { clientLabel } from '../client-label';
import { Badge, Button, Modal, Notice, Spinner } from '../components';
import { DiffHunks } from '../DiffHunks';
import { useDraftGuard } from '../drafts';
import { countText } from '../format';
import { t } from '../i18n';
import type { PageProps } from '../main';
import { SetupHandoff } from './SetupHandoff';

const agentOf = (path: string) => {
  if (path.startsWith('.gemini/antigravity') || path.startsWith('.agent/'))
    return clientLabel('antigravity');
  const root = path.split('/')[0] ?? '';
  if (root === '.github') return clientLabel('copilot');
  return root.startsWith('.') ? clientLabel(root.slice(1)) : root;
};

/** Project-root files that only one agent reads; `AGENTS.md` and the kit manifest stay shared. */
const agentRootFiles: Record<string, string> = {
  'CLAUDE.md': 'claude',
  '.mcp.json': 'claude',
  'GEMINI.md': 'gemini',
  'opencode.json': 'opencode',
};

/** File counts per agent folder; files outside agent folders count as shared. */
function agentTotals(changes: PlanView['changes']) {
  const totals = new Map<string, number>();
  for (const { path } of changes) {
    const root = path.split('/')[0] ?? '';
    const owner = agentRootFiles[path];
    const agent = owner ? clientLabel(owner) : path.includes('/') ? agentOf(path) : root;
    const label = agent === root || agent === root.slice(1) ? t('Shared files') : agent;
    totals.set(label, (totals.get(label) ?? 0) + 1);
  }
  return [...totals].sort(([, left], [, right]) => right - left);
}

/** Files of one Skill across agent folders form one group; everything else stays a single row. */
function groupChanges(changes: PlanView['changes']) {
  const groups: {
    key: string;
    skill?: string;
    items: { value: PlanView['changes'][number]; index: number }[];
  }[] = [];
  const bySkill = new Map<string, (typeof groups)[number]>();
  changes.forEach((value, index) => {
    const skill = /^\.[^/]+\/skills\/([^/]+)\//.exec(value.path)?.[1];
    if (!skill) {
      groups.push({ key: value.path, items: [{ value, index }] });
      return;
    }
    let group = bySkill.get(skill);
    if (!group) {
      group = { key: `skill:${skill}`, skill, items: [] };
      bySkill.set(skill, group);
      groups.push(group);
    }
    group.items.push({ value, index });
  });
  return groups;
}

export function PlanReview({
  plan: initial,
  onClose,
  onApplied,
  notify,
  state,
  navigate,
  onLeaveOut,
}: {
  /** Takes one item out of the kit; the caller closes this review and asks for a new plan. */
  onLeaveOut?: (entryId: string) => void;
  plan: PlanView;
  onClose: () => void;
  onApplied: () => void;
  notify: PageProps['notify'];
  state: PageProps['state'];
  navigate: PageProps['navigate'];
}): ReactNode {
  const [plan, setPlan] = useState(initial);
  const [file, setFile] = useState(0);
  const [busy, setBusy] = useState(false);
  useDraftGuard(busy, t('Applying project changes'));
  const [view, setView] = useState<'changes' | 'before' | 'after'>('changes');
  const change = plan.changes[file];
  const groups = groupChanges(plan.changes);
  const totals = agentTotals(plan.changes);
  const entryFor = (skill?: string) =>
    state.entries.find(
      (entry) =>
        plan.entries.includes(entry.id) && entry.kind === 'skill' && slug(entry.name) === skill,
    )?.id;
  const [preview, setPreview] = useState<FilePreview>();
  useEffect(() => {
    let live = true;
    setPreview(undefined);
    if (change)
      void call('GET /api/v2/plans/:id/changes/:index', undefined, {
        params: { id: plan.id, index: String(change.index) },
      })
        .then((value) => {
          if (live) setPreview(value);
        })
        .catch((error) => {
          if (live) notify(error.message, true);
        });
    return () => {
      live = false;
    };
  }, [plan.id, change, notify]);
  const content = !change
    ? t('Your project already matches this kit.')
    : !preview
      ? t('Loading file preview…')
      : view === 'before'
        ? preview.before
        : preview.after;
  const diffable = Boolean(preview?.hunks);
  const shown = view === 'changes' && !diffable ? 'after' : view;
  async function apply(): Promise<void> {
    setBusy(true);
    try {
      setPlan(await call('POST /api/v2/plans/:id/apply', undefined, { params: { id: plan.id } }));
      onApplied();
      notify(
        t(
          plan.purpose === 'document'
            ? 'Document updated.'
            : 'Project kit applied. Start or reload your agent session.',
        ),
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : t('Setup failed'), true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        plan.purpose === 'document'
          ? plan.status === 'applied'
            ? t('Document updated.')
            : t('Review document changes')
          : plan.status === 'applied'
            ? t('Your project is ready.')
            : t('Review your setup')
      }
      subtitle={`${shortPath(plan.projectPath)} · ${plan.providers.map(clientLabel).join(', ')}`}
      onClose={onClose}
      closeDisabled={busy}
      wide
    >
      {plan.status === 'applied' && plan.purpose !== 'document' && (
        <SetupHandoff
          plan={plan}
          state={state}
          onHistory={() => {
            onClose();
            navigate('activity');
          }}
        />
      )}
      {plan.status === 'planned' && plan.changes.length > 0 && (
        <p className="plan-summary">
          {t(
            '{{added}} files added, {{modified}} changed, {{removed}} removed. Nothing is written until you apply, and Activity can roll it back.',
            {
              added: plan.changes.filter((item) => item.operation === 'create').length,
              modified: plan.changes.filter((item) => item.operation === 'modify').length,
              removed: plan.changes.filter((item) => item.operation === 'remove').length,
            },
          )}
        </p>
      )}
      {plan.status === 'planned' && totals.length > 1 && (
        <ul className="plan-agent-totals" aria-label={t('Files per agent')}>
          {totals.map(([agent, count]) => (
            <li key={agent}>
              {agent} <span>{countText(count, 'file')}</span>
            </li>
          ))}
        </ul>
      )}
      <details className="plan-file-review" open={plan.status !== 'applied'}>
        <summary>{t('Inspect file changes')}</summary>
        <div className="plan-layout">
          <div className="plan-files">
            <p className="eyebrow">
              {plan.changes.length}
              {t(' FILE CHANGES')}
            </p>
            {groups.map((group) => {
              const button = ({ value, index }: (typeof group.items)[number]) => (
                <button
                  type="button"
                  key={value.path}
                  title={value.path}
                  className={`plan-file ${file === index ? 'active' : ''}`}
                  onClick={() => setFile(index)}
                >
                  <FileCode2 size={14} />
                  <span>
                    {group.skill
                      ? (value.path.split(`/${group.skill}/`)[1] ?? value.path)
                      : value.path}
                  </span>
                  {group.skill && <small>{agentOf(value.path)}</small>}
                  <Badge
                    tone={
                      value.operation === 'remove'
                        ? 'red'
                        : value.operation === 'modify'
                          ? 'amber'
                          : 'green'
                    }
                  >
                    {value.operation === 'remove' ? '−' : value.operation === 'modify' ? 'M' : '+'}
                  </Badge>
                </button>
              );
              if (!group.skill) return group.items.map(button);
              return (
                <details
                  key={group.key}
                  className="plan-group"
                  open={groups.length <= 8 || group.items.some((item) => item.index === file)}
                >
                  <summary>
                    {plan.status === 'planned' && onLeaveOut && entryFor(group.skill) && (
                      <button
                        type="button"
                        className="inline-button plan-leave-out"
                        onClick={(event) => {
                          event.preventDefault();
                          onLeaveOut(entryFor(group.skill)!);
                        }}
                      >
                        {t('Leave out')}
                      </button>
                    )}
                    <strong>{group.skill}</strong>
                    <small>
                      {[...new Set(group.items.map((item) => agentOf(item.value.path)))].join(', ')}
                      {' · '}
                      {countText(group.items.length, 'file')}
                    </small>
                  </summary>
                  {group.items.map(button)}
                </details>
              );
            })}
          </div>
          <div className="plan-content">
            <div className="code-toolbar">
              <span>{change?.reason || t('No file selected')}</span>
              <div className="segmented">
                {(['changes', 'before', 'after'] as const)
                  .filter((option) => option !== 'changes' || diffable)
                  .map((option) => (
                    <button
                      type="button"
                      key={option}
                      className={shown === option ? 'active' : ''}
                      onClick={() => setView(option)}
                    >
                      {t(
                        option === 'changes' ? 'Changes' : option === 'before' ? 'Before' : 'After',
                      )}
                    </button>
                  ))}
              </div>
            </div>
            {preview && (preview.redacted || preview.truncated) && (
              <Notice>
                {preview.redacted ? t('Sensitive-looking text is masked. ') : ''}
                {preview.truncated
                  ? t('Preview is truncated; full bytes remain in the private plan.')
                  : ''}
              </Notice>
            )}
            {shown === 'changes' && preview?.hunks ? (
              preview.hunks.length ? (
                <DiffHunks hunks={preview.hunks} />
              ) : (
                <pre>{t('Only line endings or whitespace differ.')}</pre>
              )
            ) : (
              <pre>{content}</pre>
            )}
          </div>
        </div>
        <details className="warnings">
          <summary>
            {plan.warnings.length}
            {t(' compatibility notes')}
          </summary>
          {plan.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </details>
      </details>
      <div className="modal-actions">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {plan.status === 'applied' ? t('Done') : t('Back to kit')}
        </Button>
        {plan.status === 'planned' && (
          <Button
            onClick={() => void apply()}
            disabled={busy || (plan.changes.length === 0 && !plan.requiresAdoption)}
          >
            {busy ? (
              <Spinner text={t('Applying kit')} />
            ) : (
              <>
                {plan.changes.length
                  ? t('Apply {{count}} changes', { count: plan.changes.length })
                  : t('Confirm reviewed kit')}{' '}
                <ArrowRight size={16} />
              </>
            )}
          </Button>
        )}
      </div>
    </Modal>
  );
}
