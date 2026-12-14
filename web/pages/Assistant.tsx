import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Paperclip, Plus, Square, Trash2, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { AssetSummary } from '../../src/services/asset-model';
import { formatDate } from '../api';
import type { ShellProps } from '../app/CatalogPage';
import { call, type Success } from '../app/client';
import { ATTACH_KEY } from '../assistant/attach';
import { ModelPicker, useProviders } from '../assistant/ModelPicker';
import {
  CreateMcpProposal,
  CreatePluginProposal,
  CreateProposal,
  EditProposal,
} from '../assistant/Proposals';
import { parseReply, streamChat } from '../assistant/stream';
import { Button, Modal, SearchBox, Spinner } from '../components';
import { copiesText, countText } from '../format';
import { t } from '../i18n';
import { Select } from '../Select';
import { AssetCopies } from './AssetCopies';
import { where } from './AssetRow';

const starters = [
  'Which of my Skills fit this project, and which are missing?',
  'Find Skills in my library that overlap or duplicate each other.',
  'Review my global CLAUDE.md and AGENTS.md for outdated or conflicting rules.',
  'Write a Skill for how I want commit messages written.',
];

function Prose({ text }: { text: string }): ReactNode {
  const paragraphs = text.trim().split(/\n{2,}/);
  return (
    <>
      {paragraphs.map((paragraph, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs of one finished reply never reorder
        <p key={index}>
          {paragraph.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, partIndex) =>
            part.startsWith('`') && part.endsWith('`') && part.length > 1 ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: inline fragments of a static string
              <code key={partIndex}>{part.slice(1, -1)}</code>
            ) : part.startsWith('**') && part.endsWith('**') && part.length > 3 ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: inline fragments of a static string
              <strong key={partIndex}>{part.slice(2, -2)}</strong>
            ) : (
              part
            ),
          )}
        </p>
      ))}
    </>
  );
}

function Reply({
  text,
  feedback,
  reviewRuleId,
  props,
  projectId,
}: {
  text: string;
  feedback?: string;
  reviewRuleId?: string;
  props: ShellProps;
  projectId?: string;
}): ReactNode {
  return (
    <>
      {parseReply(text).map((block, index) => {
        const key = `${block.type}-${index}`;
        if (block.type === 'text') return <Prose key={key} text={block.text} />;
        if (reviewRuleId && !(block.type === 'edit' && block.target === `rule:${reviewRuleId}`))
          return block.type === 'code' ? (
            <pre key={key} className="rs-code">
              {block.text}
            </pre>
          ) : (
            <p key={key}>{t('This proposal does not target the selected Directive.')}</p>
          );
        if (block.type === 'edit')
          return (
            <EditProposal
              key={key}
              feedback={feedback}
              refresh={props.refresh}
              target={block.target}
              content={block.content}
              notify={props.notify}
            />
          );
        if (block.type === 'create-plugin')
          return (
            <CreatePluginProposal
              key={key}
              proposal={block}
              projects={props.state.projects}
              defaultProject={projectId}
              notify={props.notify}
            />
          );
        if (block.type === 'create-mcp')
          return <CreateMcpProposal key={key} proposal={block} notify={props.notify} />;
        if (block.type === 'create')
          return (
            <CreateProposal
              key={key}
              proposal={block}
              projects={props.state.projects}
              defaultProject={projectId}
              notify={props.notify}
            />
          );
        return (
          <pre key={key} className="rs-code">
            {block.text}
          </pre>
        );
      })}
    </>
  );
}

function AttachPicker({
  onPick,
  onClose,
  projects,
}: {
  onPick: (asset: AssetSummary) => void;
  onClose: () => void;
  projects: ShellProps['state']['projects'];
}): ReactNode {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState<AssetSummary>();
  const results = useQuery({
    queryKey: ['attach-search', query],
    queryFn: ({ signal }) =>
      call('GET /api/v2/assets', { q: query, view: 'families', limit: 12 }, { signal }),
    enabled: query.trim().length > 1,
  });
  if (family)
    return (
      <AssetCopies
        family={family}
        criteria={{ q: query }}
        projects={projects}
        subtitle={t('Choose a copy to attach')}
        onClose={() => setFamily(undefined)}
        onOpen={onPick}
      />
    );
  return (
    <div className="rs-attach-picker">
      <div className="rs-attach-head">
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t('Find a Skill, rule or file…')}
        />
        <button type="button" className="rs-icon-button" onClick={onClose} aria-label={t('Close')}>
          <X size={15} />
        </button>
      </div>
      <ul>
        {results.data?.items.map((asset) => (
          <li key={asset.id}>
            <button
              type="button"
              onClick={() => (asset.familyId ? setFamily(asset) : onPick(asset))}
            >
              <strong>{asset.name}</strong>
              <small>
                {asset.familyId
                  ? asset.installCount
                    ? copiesText(asset.installCount)
                    : countText(asset.versionCount, 'version')
                  : asset.description}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {results.isSuccess && !results.data.items.length && (
        <p>{t('Nothing matches these filters.')}</p>
      )}
    </div>
  );
}

export function Assistant(props: ShellProps): ReactNode {
  const { state } = props;
  const queryClient = useQueryClient();
  const providers = useProviders();
  const conversations = useQuery({
    queryKey: ['conversations'],
    queryFn: () => call('GET /api/v2/ai/conversations'),
  });
  const [active, setActive] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const [messages, setMessages] = useState<
    { role: 'user' | 'assistant'; content: string; reviewRuleId?: string }[]
  >([]);
  const [choice, setChoice] = useState<{ provider: string; model: string }>();
  const [projectId, setProjectId] = useState('');
  const [attached, setAttached] = useState<AssetSummary[]>([]);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState('');
  const [review, setReview] = useState<{ reply: string; ruleId: string; feedback: string }>();
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const abort = useRef<AbortController>(undefined);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (choice || !providers.data) return;
    const saved = providers.data.preferences.tasks.chat;
    const first = providers.data.providers.find((provider) => provider.available);
    setChoice(
      saved ?? (first ? { provider: first.id, model: first.suggested[0] ?? '' } : undefined),
    );
  }, [providers.data, choice]);

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(ATTACH_KEY);
      sessionStorage.removeItem(ATTACH_KEY);
    } catch {}
    if (!raw) return;
    void call('GET /api/v2/asset', { id: raw })
      .then((asset) =>
        setAttached((current) => [...current.filter((item) => item.id !== asset.id), asset]),
      )
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (streaming) end.current?.scrollIntoView({ block: 'end' });
  });

  useEffect(() => () => abort.current?.abort(), []);

  const open = async (id: string) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setStreaming(false);
    let conversation: Success<'GET /api/v2/ai/conversation'>;
    try {
      conversation = await call(
        'GET /api/v2/ai/conversation',
        { id },
        { signal: controller.signal },
      );
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : String(failure));
      return;
    }
    if (controller.signal.aborted) return;
    setReview(undefined);
    setAttached([]);
    setActive(id);
    setMessages([...conversation.messages]);
    setChoice({ provider: conversation.provider, model: conversation.model });
    setProjectId(conversation.projectId ?? '');
    setError('');
    requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'end' }));
  };
  const reset = () => {
    abort.current?.abort();
    abort.current = undefined;
    setStreaming(false);
    setReview(undefined);
    setActive(undefined);
    setMessages([]);
    setAttached([]);
    setError('');
  };
  const remove = async (id: string) => {
    await call('POST /api/v2/ai/conversation/delete', { id });
    if (id === active) reset();
    await queryClient.invalidateQueries({ queryKey: ['conversations'] });
  };
  const hasHistory = !!conversations.data?.length || !!active || messages.length > 0;
  const chosenProvider = providers.data?.providers.find((item) => item.id === choice?.provider);
  const chosenMissing = chosenProvider && !chosenProvider.available ? chosenProvider : undefined;
  const chosenUnavailable =
    !!chosenMissing && (chosenMissing.kind === 'cli' || !!chosenMissing.secret);
  const send = async (text = draft, directiveId?: string) => {
    const message = text.trim();
    if (!message || streaming || chosenUnavailable) return;
    abort.current?.abort();
    if (!directiveId) setDraft('');
    setError('');
    setMessages((current) => [
      ...current,
      { role: 'user', content: message },
      { role: 'assistant', content: '', reviewRuleId: directiveId },
    ]);
    setStreaming(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await streamChat(
        {
          conversationId: active,
          provider: choice?.provider,
          model: choice?.model,
          message,
          reviewRuleId: directiveId,
          projectId,
          attached: directiveId ? [`rule:${directiveId}`] : attached.map((asset) => asset.id),
        },
        (event) => {
          if (controller.signal.aborted) return;
          if (event.type === 'meta') setActive(event.conversationId);
          else if (event.type === 'delta')
            setMessages((current) => {
              const next = [...current];
              const last = next.at(-1);
              if (last?.role === 'assistant')
                next[next.length - 1] = { ...last, content: last.content + event.text };
              return next;
            });
          else if (event.type === 'error') setError(event.message);
        },
        controller.signal,
      );
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : 'The assistant stopped.');
    } finally {
      if (abort.current === controller) {
        setStreaming(false);
        setMessages((current) =>
          current.at(-1)?.role === 'assistant' && !current.at(-1)?.content
            ? current.slice(0, -1)
            : current,
        );
      }
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
    }
  };

  const noProvider =
    providers.data && !providers.data.providers.some((provider) => provider.available);
  if (conversations.isPending) return <Spinner text={t('Loading…')} />;
  return (
    <div className="rs-page rs-assistant" data-history={hasHistory}>
      {review && (
        <Modal title={t('Revise a review directive')} onClose={() => setReview(undefined)}>
          <Select
            label={t('Directive')}
            value={review.ruleId}
            searchable
            options={[
              { value: '', label: t('Choose a directive') },
              ...state.rules.map((rule) => ({
                value: rule.id,
                label: `${rule.name} · ${rule.scope}`,
              })),
            ]}
            onValueChange={(ruleId) => setReview({ ...review, ruleId })}
          />
          <label>
            {t('Your feedback')}
            <textarea
              rows={4}
              maxLength={12000}
              value={review.feedback}
              onChange={(event) => setReview({ ...review, feedback: event.target.value })}
            />
          </label>
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setReview(undefined)}>
              {t('Cancel')}
            </Button>
            <Button
              disabled={
                !review.feedback.trim() ||
                !review.ruleId ||
                streaming ||
                !choice?.provider ||
                chosenUnavailable
              }
              onClick={() => {
                const message = [
                  t('Propose a text edit to the attached Directive based on my feedback.'),
                  [t('Your feedback'), review.feedback.trim()].join('\n'),
                  [t('Review excerpt'), review.reply.slice(0, 2500)].join('\n'),
                ].join('\n\n');
                setReview(undefined);
                void send(message, review.ruleId);
              }}
            >
              {t('Request proposal')}
            </Button>
          </div>
        </Modal>
      )}
      {hasHistory && (
        <aside className="rs-conversations" aria-label={t('Conversations')}>
          <Button variant="secondary" disabled={!active && !messages.length} onClick={reset}>
            <Plus size={15} /> {t('New conversation')}
          </Button>
          <ul>
            {conversations.data?.map((conversation) => (
              <li
                key={conversation.id}
                aria-current={conversation.id === active ? 'true' : undefined}
              >
                <button type="button" onClick={() => void open(conversation.id)}>
                  <span>{conversation.title}</span>
                  <small>{formatDate(conversation.updatedAt)}</small>
                </button>
                <button
                  type="button"
                  className="rs-icon-button"
                  data-confirm={confirmDelete === conversation.id}
                  aria-label={
                    confirmDelete === conversation.id
                      ? t('Click again to delete this conversation')
                      : t('Delete conversation')
                  }
                  title={
                    confirmDelete === conversation.id
                      ? t('Click again to delete this conversation')
                      : t('Delete conversation')
                  }
                  onBlur={() => setConfirmDelete(undefined)}
                  onClick={() =>
                    confirmDelete === conversation.id
                      ? void remove(conversation.id)
                      : setConfirmDelete(conversation.id)
                  }
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}
      <section className="rs-chat">
        <div className="rs-chat-scroll">
          {messages.length === 0 ? (
            <div className="rs-chat-empty">
              <h1>{t('Assistant')}</h1>
              <p>
                {t(
                  'Ask about your library, review rules and memories, or have it write a new Skill. It proposes changes; you apply them.',
                )}
              </p>
              {noProvider && (
                <p className="rs-attention">
                  {t(
                    'No AI provider is ready. Install a CLI such as Claude Code or add an API key in Settings.',
                  )}
                </p>
              )}
              <div className="rs-starters">
                {starters.map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    disabled={chosenUnavailable}
                    onClick={() => void send(t(starter))}
                  >
                    {t(starter)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: messages append within a conversation
                key={`${active ?? 'new'}-${index}`}
                className="rs-message"
                data-role={message.role}
              >
                {message.role === 'assistant' ? (
                  message.content ? (
                    <>
                      <Reply
                        reviewRuleId={message.reviewRuleId}
                        feedback={
                          messages[index - 1]?.role === 'user'
                            ? messages[index - 1]?.content
                            : undefined
                        }
                        text={message.content}
                        props={props}
                        projectId={projectId || undefined}
                      />
                      {!streaming && state.rules.length > 0 && (
                        <Button
                          variant="ghost"
                          disabled={!choice?.provider || chosenUnavailable}
                          onClick={() =>
                            setReview({ reply: message.content, ruleId: '', feedback: '' })
                          }
                        >
                          {t('Revise a review directive')}
                        </Button>
                      )}
                    </>
                  ) : (
                    <Spinner text={t('Thinking…')} />
                  )
                ) : (
                  <p>{message.content}</p>
                )}
              </div>
            ))
          )}
          {error && (
            <p className="rs-chat-error" role="alert">
              {error}
            </p>
          )}
          <div ref={end} />
        </div>
        <form
          className="rs-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          {chosenMissing && (
            <p className="rs-attention" role="status">
              <span>
                {chosenMissing.kind === 'cli'
                  ? t('The selected AI CLI is not installed. Choose another Provider.')
                  : chosenMissing.secret
                    ? t(
                        '{{provider}} needs an API key. Add one in Settings or choose another Provider.',
                        {
                          provider: chosenMissing.label,
                        },
                      )
                    : t('{{provider}} did not respond. Start it or choose another Provider.', {
                        provider: chosenMissing.label,
                      })}
              </span>
              <button
                type="button"
                className="inline-button"
                disabled={providers.isFetching}
                onClick={() => void providers.refetch()}
              >
                {t('Check again')}
              </button>
            </p>
          )}
          {attached.length > 0 && (
            <div className="rs-attached">
              {attached.map((asset) => (
                <span
                  key={asset.id}
                  title={
                    [
                      asset.documentId ? where(asset, state.projects) : asset.source?.name,
                      asset.path,
                      asset.revisionLabel,
                      asset.digest?.slice(0, 10),
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                >
                  {asset.name}
                  <button
                    type="button"
                    aria-label={t('Remove {{name}}', { name: asset.name })}
                    onClick={() =>
                      setAttached((current) => current.filter((item) => item.id !== asset.id))
                    }
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {picking && (
            <AttachPicker
              projects={state.projects}
              onClose={() => setPicking(false)}
              onPick={(asset) => {
                setAttached((current) =>
                  [...current.filter((item) => item.id !== asset.id), asset].slice(-4),
                );
                setPicking(false);
              }}
            />
          )}
          <textarea
            value={draft}
            rows={3}
            placeholder={t('Ask, or describe a Skill you want written…')}
            aria-label={t('Message')}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <div className="rs-composer-bar">
            <button
              type="button"
              className="rs-icon-button"
              aria-label={t('Attach from library')}
              title={t('Attach from library')}
              onClick={() => setPicking((value) => !value)}
            >
              <Paperclip size={16} />
            </button>
            <Select
              label={t('Project')}
              value={projectId || 'none'}
              searchable
              onValueChange={(value) => setProjectId(value === 'none' ? '' : value)}
              options={[
                { value: 'none', label: t('No project') },
                ...state.projects
                  .map((project) => ({ value: project.id, label: project.name }))
                  .sort((left, right) => left.label.localeCompare(right.label)),
              ]}
            />
            <ModelPicker
              compact
              provider={choice?.provider ?? ''}
              model={choice?.model ?? ''}
              onChange={setChoice}
            />
            <span className="rs-spacer" />
            {streaming ? (
              <Button variant="secondary" onClick={() => abort.current?.abort()}>
                <Square size={13} /> {t('Stop')}
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={!draft.trim() || !choice?.provider || chosenUnavailable}
              >
                <ArrowUp size={15} /> {t('Send')}
              </Button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
