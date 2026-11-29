import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Paperclip, Plus, Square, Trash2, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Conversation } from '../../src/services/ai/Assistant';
import type { AssetPage, AssetSummary } from '../../src/services/asset-model';
import { v2 } from '../app/client';
import { ATTACH_KEY } from '../assistant/attach';
import { ModelPicker, useProviders } from '../assistant/ModelPicker';
import {
  CreateMcpProposal,
  CreatePluginProposal,
  CreateProposal,
  EditProposal,
} from '../assistant/Proposals';
import { parseReply, streamChat } from '../assistant/stream';
import { Button, SearchBox, Spinner } from '../components';
import { t } from '../i18n';
import type { PageProps } from '../main';
import { Select } from '../Select';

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
  props,
  projectId,
}: {
  text: string;
  props: PageProps;
  projectId?: string;
}): ReactNode {
  return (
    <>
      {parseReply(text).map((block, index) => {
        const key = `${block.type}-${index}`;
        if (block.type === 'text') return <Prose key={key} text={block.text} />;
        if (block.type === 'edit')
          return (
            <EditProposal
              key={key}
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
}: {
  onPick: (asset: AssetSummary) => void;
  onClose: () => void;
}): ReactNode {
  const [query, setQuery] = useState('');
  const results = useQuery({
    queryKey: ['attach-search', query],
    queryFn: ({ signal }) => v2<AssetPage>('assets', { q: query, limit: 12 }, { signal }),
    enabled: query.trim().length > 1,
  });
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
            <button type="button" onClick={() => onPick(asset)}>
              <strong>{asset.name}</strong>
              <small>{asset.description}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Assistant(props: PageProps): ReactNode {
  const { state } = props;
  const queryClient = useQueryClient();
  const providers = useProviders();
  const conversations = useQuery({
    queryKey: ['conversations'],
    queryFn: () => v2<Omit<Conversation, 'messages'>[]>('ai/conversations'),
  });
  const [active, setActive] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const [choice, setChoice] = useState<{ provider: string; model: string }>();
  const [projectId, setProjectId] = useState('');
  const [attached, setAttached] = useState<AssetSummary[]>([]);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState('');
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
    void v2<AssetSummary>('asset', { id: raw })
      .then((asset) =>
        setAttached((current) => [...current.filter((item) => item.id !== asset.id), asset]),
      )
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (streaming) end.current?.scrollIntoView({ block: 'end' });
  });

  const open = async (id: string) => {
    abort.current?.abort();
    const conversation = await v2<Conversation>('ai/conversation', { id });
    setActive(id);
    setMessages(conversation.messages.map(({ role, content }) => ({ role, content })));
    setChoice({ provider: conversation.provider, model: conversation.model });
    setProjectId(conversation.projectId ?? '');
    setError('');
    requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'end' }));
  };
  const reset = () => {
    abort.current?.abort();
    setActive(undefined);
    setMessages([]);
    setAttached([]);
    setError('');
  };
  const remove = async (id: string) => {
    await v2('ai/conversation/delete', { id }, { method: 'POST', body: {} });
    if (id === active) reset();
    await queryClient.invalidateQueries({ queryKey: ['conversations'] });
  };
  const send = async (text = draft) => {
    const message = text.trim();
    if (!message || streaming) return;
    setDraft('');
    setError('');
    setMessages((current) => [
      ...current,
      { role: 'user', content: message },
      { role: 'assistant', content: '' },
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
          projectId,
          attached: attached.map((asset) => asset.id),
        },
        (event) => {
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
      setStreaming(false);
      setMessages((current) =>
        current.at(-1)?.role === 'assistant' && !current.at(-1)?.content
          ? current.slice(0, -1)
          : current,
      );
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
    }
  };

  const noProvider =
    providers.data && !providers.data.providers.some((provider) => provider.available);
  return (
    <div className="rs-page rs-assistant">
      <aside className="rs-conversations">
        <Button variant="secondary" onClick={reset}>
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
                <small>{new Date(conversation.updatedAt).toLocaleDateString()}</small>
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
                  <button key={starter} type="button" onClick={() => void send(t(starter))}>
                    {t(starter)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: messages only append
              <div key={index} className="rs-message" data-role={message.role}>
                {message.role === 'assistant' ? (
                  message.content ? (
                    <Reply
                      text={message.content}
                      props={props}
                      projectId={projectId || undefined}
                    />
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
          {attached.length > 0 && (
            <div className="rs-attached">
              {attached.map((asset) => (
                <span key={asset.id}>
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
              <Button type="submit" disabled={!draft.trim() || !choice?.provider}>
                <ArrowUp size={15} /> {t('Send')}
              </Button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
