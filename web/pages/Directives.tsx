import { useQuery } from '@tanstack/react-query';
import { hunks, lines } from 'effect/TextDiff';
import { Layers2, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import type { Rule } from '../../src/core/model';
import { AiAssist } from '../AiAssist';
import type { ShellProps } from '../app/CatalogPage';
import { call } from '../app/client';
import { Badge, Button, CopyButton, Empty, Notice, PageHeader, Spinner } from '../components';
import { DiffHunks } from '../DiffHunks';
import { definitionId } from '../definition-id';
import { requestDiscard, useDraftGuard } from '../drafts';
import { t } from '../i18n';

import { Select } from '../Select';
import { useMountedRef } from '../useMountedRef';

export function Directives(props: ShellProps): ReactNode {
  const { state } = props;
  const [selected, setSelected] = useState<Rule | undefined>(state.rules[0]);
  const [newKey, setNewKey] = useState(0);
  const create = () =>
    requestDiscard(() => {
      setNewKey((value) => value + 1);
      setSelected({
        id: '',
        name: '',
        scope: 'global',
        content: '',
        enabled: true,
        priority: 50,
        provenance: 'Custom',
      });
    });
  const groups = [
    'global',
    ...new Set(state.rules.map((rule) => rule.scope).filter((scope) => scope !== 'global')),
  ];
  return (
    <>
      <PageHeader
        title={t('Directives')}
        description={t(
          'Standing instructions for your agents. They are written into a project’s guidance files when you set it up.',
        )}
        action={
          <Button onClick={create}>
            <Plus size={16} />
            {t('New directive')}
          </Button>
        }
      />
      <div className="directive-layout">
        <aside className="directive-sidebar">
          <div className="scope-explainer">
            <Layers2 size={20} />
            <div>
              <strong>{t('Which ones a project gets')}</strong>
              <p>
                {t(
                  'Global ones go to every project. The rest go only to projects with a matching tag.',
                )}
              </p>
            </div>
          </div>
          {groups.map((scope) => (
            <div className="directive-group" key={scope}>
              <p className="eyebrow">
                {state.projects.find((project) => project.id === scope)?.name || scope}
              </p>
              {state.rules
                .filter((rule) => rule.scope === scope)
                .sort((left, right) => left.priority - right.priority)
                .map((rule) => (
                  <button
                    type="button"
                    key={rule.id}
                    className={selected?.id === rule.id ? 'active' : ''}
                    onClick={() => requestDiscard(() => setSelected(rule))}
                  >
                    <span className={`rule-status ${rule.enabled ? 'enabled' : ''}`} />
                    <span>{rule.name}</span>
                    {state.ruleFindings?.some((value) => value.id === rule.id) && (
                      <Badge tone="amber">{t('Review')}</Badge>
                    )}
                    <small>{rule.priority}</small>
                  </button>
                ))}
            </div>
          ))}
        </aside>
        <div className="directive-editor">
          {selected ? (
            <RuleEditor
              {...props}
              key={`${selected.id}-${newKey}`}
              rule={selected}
              onRemove={() => setSelected(state.rules.find((rule) => rule.id !== selected.id))}
            />
          ) : (
            <Empty
              title={t('Write it once.')}
              text={t('Add a directive that tells your agents how you like to build.')}
            >
              <Button onClick={create}>{t('Create a directive')}</Button>
            </Empty>
          )}
        </div>
      </div>
    </>
  );
}

export function RuleEditor({
  state,
  rule,
  refresh,
  notify,
  onRemove,
  onDirtyChange,
}: ShellProps & {
  rule: Rule;
  onRemove: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}): ReactNode {
  const [value, setValue] = useState(rule);
  const mounted = useMountedRef();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(rule);
  const [historyOpen, setHistoryOpen] = useState(false);
  const previous = useQuery({
    queryKey: ['rule-previous', saved.id],
    enabled: Boolean(saved.id && historyOpen),
    queryFn: ({ signal }) =>
      call('GET /api/v2/rules/:id/previous', undefined, { params: { id: saved.id }, signal }),
  });
  const [deleting, setDeleting] = useState(false);
  const [aiDirty, setAiDirty] = useState(false);
  const dirty = busy || aiDirty || JSON.stringify(value) !== JSON.stringify(saved);
  useDraftGuard(dirty && !onDirtyChange, 'Directive');
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const scopes = [
    'global',
    'mobile',
    'web',
    'backend',
    'react-native',
    'expo',
    'ios',
    'swift',
    'android',
    'kotlin',
    'macos',
    'typescript',
    'javascript',
    'go',
    'bun',
    'hono',
    'nextjs',
  ];
  const update = <Key extends keyof Rule>(key: Key, next: Rule[Key]) =>
    setValue((current) => ({ ...current, [key]: next }));
  function mutationFailed(error: unknown): void {
    const message = error instanceof Error ? error.message : t('Operation failed');
    setSaveError(message);
    notify(message, true);
  }
  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaveError('');
    setBusy(true);
    try {
      const definition = {
        ...value,
        id: value.id || definitionId(value.name, state.rules),
      };
      const next = saved.id
        ? await call(
            'PATCH /api/v2/rules/:id',
            { value: definition, expected: saved },
            { params: { id: saved.id } },
          )
        : await call('POST /api/v2/rules', definition);
      setValue(next);
      setSaved(next);
      await refresh();
      notify(t('Directive saved. Apply a new setup plan to refresh project files.'));
    } catch (error) {
      mutationFailed(error);
    } finally {
      setBusy(false);
    }
  }
  async function remove(): Promise<void> {
    setSaveError('');
    setBusy(true);
    try {
      await call(
        'POST /api/v2/rules/:id/remove',
        { expected: saved },
        { params: { id: value.id } },
      );
      await refresh();
      if (mounted.current) onRemove();
    } catch (error) {
      mutationFailed(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="editor-form" onSubmit={(event) => void save(event)}>
      <fieldset className="editor-fields" disabled={busy} aria-label={t('Directive fields')}>
        {saveError && (
          <Notice tone="warning">
            <p>{t(saveError)}</p>
            <p>{t('Keep a copy of your draft before reopening the saved Directive.')}</p>
            <CopyButton label={t('Copy draft')} text={JSON.stringify(value, null, 2)} />
          </Notice>
        )}
        <div className="editor-heading">
          <p className="eyebrow">{t('DIRECTIVE EDITOR')}</p>
          <div className="button-row">
            {dirty && <Badge tone="amber">{t('Unsaved')}</Badge>}
            <label className="switch-label">
              <input
                type="checkbox"
                checked={value.enabled}
                onChange={(event) => update('enabled', event.target.checked)}
              />
              <span className="switch" />
              {t('Enabled')}
            </label>
          </div>
        </div>
        {state.ruleFindings
          ?.find((rule) => rule.id === value.id)
          ?.findings.map((finding) => (
            <Notice key={finding.code} tone="warning">
              {finding.message}
            </Notice>
          ))}
        <label>
          {t('Title')}
          <input
            autoComplete="off"
            className="title-input"
            value={value.name}
            onChange={(event) => update('name', event.target.value)}
            placeholder={t('A clear, memorable instruction')}
            required
          />
        </label>
        <div className="form-two-columns">
          <label htmlFor="directive-scope">
            {t('Applies to')}
            <Select
              label={t('Applies to')}
              id="directive-scope"
              value={value.scope}
              onValueChange={(scope) => update('scope', scope)}
              searchable
              options={[
                ...scopes.map((scope) => ({
                  value: scope,
                  label: scope === 'global' ? t('Every project') : scope,
                  group: t('Scope'),
                })),
                ...state.projects.map((project) => ({
                  value: project.id,
                  label: project.name,
                  group: t('Only this project'),
                })),
              ]}
            />
          </label>
          <label>
            {t('Priority ')}
            <span>{t('Lower numbers are written first')}</span>
            <input
              autoComplete="off"
              type="number"
              min={0}
              max={1000}
              value={value.priority}
              onChange={(event) => update('priority', Number(event.target.value))}
            />
          </label>
        </div>
        <AiAssist
          onDirtyChange={setAiDirty}
          settings={state.settings}
          task="rule"
          label={t('Create, improve or format this directive')}
          current={JSON.stringify({
            name: value.name,
            scope: value.scope,
            content: value.content,
            priority: value.priority,
            provenance: value.provenance,
          })}
          onUse={(draft) => {
            if (draft.kind === 'rule')
              setValue((current) => ({
                ...current,
                name: draft.name,
                scope: draft.scope,
                content: draft.content,
                priority: draft.priority,
                provenance: draft.provenance,
              }));
          }}
        />
        {saved.id && (
          <details
            open={historyOpen}
            onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
          >
            <summary>{t('Before the last Assistant edit')}</summary>
            {historyOpen &&
              (previous.isPending ? (
                <Spinner />
              ) : previous.isError ? (
                <p role="alert">
                  {previous.error.message}{' '}
                  <Button onClick={() => void previous.refetch()}>{t('Try again')}</Button>
                </p>
              ) : previous.data.previous ? (
                <>
                  <DiffHunks
                    hunks={hunks(
                      lines(value.content, previous.data.previous.content, { maxEdits: 4000 }),
                      { context: 3 },
                    )}
                  />
                  <Button
                    variant="secondary"
                    disabled={
                      previous.data.previous.content === value.content || previous.isFetching
                    }
                    onClick={() => update('content', previous.data.previous!.content)}
                  >
                    {t('Use previous text in draft')}
                  </Button>
                </>
              ) : (
                <p>{t('No Assistant edit to restore.')}</p>
              ))}
          </details>
        )}
        <label htmlFor="directive-content">{t('Directive content')}</label>
        <textarea
          id="directive-content"
          className="code-editor rule-textarea"
          value={value.content}
          onChange={(event) => update('content', event.target.value)}
          rows={16}
          spellCheck={false}
          placeholder={t('Describe the decisions your agent should make, and when they apply.')}
          required
        />
        <label>
          {t('Why this exists')}
          <input
            autoComplete="off"
            value={value.provenance}
            onChange={(event) => update('provenance', event.target.value)}
            placeholder={t('A user preference, a lesson, or an upstream source')}
          />
        </label>
        <Notice>
          {t(
            'Project files update through reviewed setup plans. A library edit does not rewrite every existing project.',
          )}
        </Notice>
        <div className="editor-bottom">
          <div className="button-row">
            {rule.id && (
              <Button variant="ghost" onClick={() => setDeleting(true)}>
                <Trash2 size={14} />
                {t('Remove')}
              </Button>
            )}
            {dirty && (
              <Button variant="ghost" onClick={() => setValue(saved)}>
                <RotateCcw size={14} />
                {t('Revert edits')}
              </Button>
            )}
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? (
              <Spinner />
            ) : (
              <>
                <Save size={15} />
                {t('Save directive')}
              </>
            )}
          </Button>
        </div>
        {deleting && (
          <Notice tone="warning">
            {t('Remove this directive from the library?')}
            <div className="button-row">
              <Button variant="danger" onClick={() => void remove()}>
                {t('Remove directive')}
              </Button>
              <Button variant="ghost" onClick={() => setDeleting(false)}>
                {t('Keep it')}
              </Button>
            </div>
          </Notice>
        )}
      </fieldset>
    </form>
  );
}
