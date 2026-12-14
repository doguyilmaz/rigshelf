import type { Conversation } from '../../api/schemas';
import { createMcpEntry } from '../../core/entries';

export type { Conversation } from '../../api/schemas';

import { randomUUID } from 'node:crypto';
import { Context, Effect, Layer, Schema, Stream, type Types } from 'effect';
import { saveRule } from '../../core/definitions';
import { createCustomSkill } from '../../core/ingest';
import type { Project, Rule } from '../../core/model';
import { hash, now, redact } from '../../core/safety';
import { reviseSkill } from '../../core/skill-revisions';
import { foldSearch } from '../../core/taxonomy';
import { Assets } from '../Assets';
import { Catalog } from '../Catalog';
import { Documents } from '../Documents';
import { Installer, type InstallTarget } from '../Installer';
import { type AiFailure, AiProviders } from './AiProviders';
import type { Task } from './catalog';
import { Embeddings } from './Embeddings';

export interface ChatRequest {
  conversationId?: string;
  provider?: string;
  model?: string;
  message: string;
  reviewRuleId?: string;
  attached?: string[];
  projectId?: string;
}

export type ChatEvent =
  | { type: 'meta'; conversationId: string; provider: string; model: string }
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

export class AssistantError extends Schema.TaggedError<AssistantError>()('AssistantError', {
  message: Schema.String,
}) {}

const MAX_CONVERSATIONS = 50;
const MAX_ATTACHED = 4;
const MAX_ATTACHED_CHARS = 40_000;
const MATCHES = 14;
const STOP = new Set(
  'the and for with that this what which from have into your about there their them they when where will would should could does skill skills ben bir bu ile için icin ne mi var'.split(
    ' ',
  ),
);

const fail = (message: string) => new AssistantError({ message });
const one = (event: ChatEvent): Stream.Stream<ChatEvent> => Stream.succeed(event);

const BASE_PROMPT = `You are the assistant inside Rigshelf, a local library of one developer's AI coding assets: Skills, MCP servers, Plugins, Agents, Commands, Hooks, Rules, instruction files (AGENTS.md, CLAUDE.md, GEMINI.md) and memories, across tools like Claude Code, Codex, Kiro, OpenCode, Antigravity and Grok.

You help review, compare, organize, fix and write these assets, and recommend which ones belong in a project. Reply in the user's language. Be concise and concrete; prefer short lists over prose. Never use filler greetings, sycophantic praise, hype words, or generic disclaimers; start directly with concrete facts, file names, and actionable proposals.

You cannot run tools or read files yourself. Everything you know about the library is in the context below. When you want to change something, propose it with a fenced block; the app shows it as a button the user confirms:

Replace an existing item's full text (use an id from the context):
\`\`\`rigshelf-edit
{"target": "<id>", "content": "<the complete new text>"}
\`\`\`

Create a new Skill:
\`\`\`rigshelf-create
{"kind": "skill", "name": "kebab-case-name", "description": "What it does and when to use it, one or two sentences", "body": "Markdown instructions without frontmatter", "tags": ["topic"]}
\`\`\`

Create a new MCP server definition (stdio command or remote URL; reference secrets as \${ENV_NAME}, never literal values):
\`\`\`rigshelf-create
{"kind": "mcp", "name": "kebab-case-name", "description": "What it gives the agent", "definition": {"transport": "stdio", "command": "npx", "args": ["-y", "package"], "env": {"API_KEY": "\${API_KEY}"}}}
\`\`\`

Bundle saved Skills into a Plugin package for a project (Skill names must exist in the library):
\`\`\`rigshelf-create
{"kind": "plugin", "name": "kebab-case-name", "description": "What the bundle is for", "skills": ["skill-name", "another-skill"]}
\`\`\`

Rules: only target ids that appear in the context; keep JSON valid (escape newlines as \\n); never include secrets or tokens. Skill names use 1-64 lowercase letters, digits and hyphens. A good description states the trigger ("Use when…"). A good body is short, specific, and leaves out what any capable agent already knows.`;

export class Assistant extends Context.Service<
  Assistant,
  {
    readonly chat: (request: ChatRequest) => Stream.Stream<ChatEvent>;
    readonly fix: (input: {
      text: string;
      instruction?: string;
      kind?: string;
    }) => Effect.Effect<string, AiFailure>;
    readonly conversations: () => Effect.Effect<Omit<Conversation, 'messages'>[]>;
    readonly conversation: (id: string) => Effect.Effect<Conversation, AssistantError>;
    readonly removeConversation: (id: string) => Effect.Effect<void>;
    readonly applyEdit: (
      target: string,
      content: string,
      revision: string,
    ) => Effect.Effect<{ ok: true }, AssistantError>;
    /** The current text a proposed edit would replace, for the review diff. */
    readonly currentContent: (
      target: string,
    ) => Effect.Effect<
      { content: string; editable: boolean; revision: string; scope?: string },
      AssistantError
    >;
    readonly createSkill: (input: {
      name: string;
      description: string;
      body: string;
      tags: string[];
      install?: InstallTarget;
    }) => Effect.Effect<{ entryId: string; installed: string[] }, AssistantError>;
    readonly createMcp: (input: {
      name: string;
      description: string;
      definition: Record<string, unknown>;
    }) => Effect.Effect<{ entryId: string }, AssistantError>;
  }
>()('rigshelf/services/ai/Assistant') {
  static readonly layer = Layer.effect(
    Assistant,
    Effect.gen(function* () {
      const { store } = yield* Catalog;
      const assets = yield* Assets;
      const documents = yield* Documents;
      const providers = yield* AiProviders;
      const installer = yield* Installer;
      const embeddings = yield* Embeddings;

      const save = (conversation: Conversation) => {
        store.put('chat', conversation);
        const old = store
          .list<Conversation>('chat')
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
          .slice(MAX_CONVERSATIONS);
        for (const item of old) store.remove('chat', item.id);
      };

      const matches = Effect.fnUntraced(function* (text: string) {
        const terms = [
          ...new Set(
            foldSearch(text)
              .split(/[^\p{L}\p{N}-]+/u)
              .filter((term) => term.length > 2 && !STOP.has(term)),
          ),
        ].slice(0, 16);
        const index = yield* assets.all();
        const lexical = index
          .filter((asset) => !asset.summary.bundled)
          .map((asset) => ({
            asset,
            score: terms.reduce((sum, term) => sum + (asset.search.includes(term) ? 1 : 0), 0),
          }))
          .filter((item) => item.score > 0)
          .sort((left, right) => right.score - left.score)
          .slice(0, MATCHES)
          .map((item) => item.asset.summary);
        const semantic = yield* embeddings.search(text, MATCHES);
        if (!semantic.length) return lexical;
        const byId = new Map(index.map((asset) => [asset.summary.id, asset.summary]));
        const merged = new Map<string, (typeof lexical)[number]>();
        for (let rank = 0; rank < MATCHES; rank++) {
          const fromSemantic = semantic[rank] ? byId.get(semantic[rank]) : undefined;
          if (fromSemantic) merged.set(fromSemantic.id, fromSemantic);
          if (lexical[rank]) merged.set(lexical[rank].id, lexical[rank]);
        }
        return [...merged.values()].slice(0, MATCHES + 6);
      });

      const attachedText = Effect.fnUntraced(function* (id: string) {
        const summary = yield* assets.get(id);
        if (!summary) return undefined;
        let content = '';
        if (summary.documentId)
          content = yield* documents.read(id).pipe(
            Effect.map((document) => document.content),
            Effect.catch(() => Effect.succeed('(unreadable)')),
          );
        else if (summary.ruleId) content = store.get<Rule>('rule', summary.ruleId)?.content ?? '';
        else if (summary.entryId) content = store.entry(summary.entryId)?.body ?? '';
        return `### ${summary.kind}: ${summary.name} (id: ${id})\n${summary.description}\n\n${redact(content).slice(0, MAX_ATTACHED_CHARS)}`;
      });

      const system = Effect.fnUntraced(function* (conversation: Conversation, message: string) {
        const parts = [BASE_PROMPT];
        const project = conversation.projectId
          ? store.get<Project>('project', conversation.projectId)
          : undefined;
        if (project) {
          const installed = (yield* assets.query({
            view: 'families',
            project: project.id,
            limit: 120,
          })).items;
          parts.push(
            `## Current project\n${project.name} (${project.path})\nStacks: ${project.stacks.join(', ') || 'unknown'}\nDependencies: ${project.dependencies.slice(0, 40).join(', ')}\nAlready installed: ${installed.map((item) => `${item.name} [${item.kind}]`).join(', ') || 'nothing yet'}`,
          );
        }
        const attached: string[] = [];
        for (const id of conversation.attached.slice(0, MAX_ATTACHED)) {
          const text = yield* attachedText(id);
          if (text) attached.push(text);
        }
        if (attached.length) parts.push(`## Attached items\n\n${attached.join('\n\n')}`);
        const found = yield* matches(
          `${message} ${conversation.messages.at(-2)?.content.slice(0, 400) ?? ''}`,
        );
        if (found.length)
          parts.push(
            `## Library items matching the question\n${found
              .map(
                (item) =>
                  `- ${item.name} [${item.kind}; shelves: ${item.shelves.join(', ')}; id: ${item.id}]: ${item.description.slice(0, 200)}`,
              )
              .join('\n')}`,
          );
        const index = yield* assets.query({ limit: 1 });
        parts.push(
          `## Library size\n${Object.entries(index.counts.kinds)
            .map(([kind, count]) => `${count} ${kind}`)
            .join(', ')}`,
        );
        return parts.join('\n\n');
      });

      const chat = (request: ChatRequest): Stream.Stream<ChatEvent> =>
        Stream.unwrap(
          Effect.gen(function* () {
            const message = request.message.trim().slice(0, 20_000);
            if (!message) return one({ type: 'error', message: 'Type a message first.' });
            const existing = request.conversationId
              ? store.get<Types.DeepMutable<Conversation>>('chat', request.conversationId)
              : undefined;
            const choice =
              request.provider !== undefined
                ? { provider: request.provider, model: request.model ?? '' }
                : existing
                  ? { provider: existing.provider, model: existing.model }
                  : yield* providers.choiceFor('chat');
            const stamp = now();
            const conversation: Types.DeepMutable<Conversation> = existing ?? {
              id: randomUUID(),
              title: message.split('\n')[0].slice(0, 80),
              provider: choice.provider,
              model: choice.model,
              attached: [],
              messages: [],
              createdAt: stamp,
              updatedAt: stamp,
            };
            conversation.provider = choice.provider;
            conversation.model = choice.model;
            if (request.projectId !== undefined)
              conversation.projectId = request.projectId || undefined;
            if (request.reviewRuleId && !store.get<Rule>('rule', request.reviewRuleId))
              return one({ type: 'error', message: 'Rule not found.' });
            if (request.reviewRuleId) conversation.attached = [`rule:${request.reviewRuleId}`];
            else if (request.attached)
              conversation.attached = [...new Set(request.attached)].slice(0, MAX_ATTACHED);
            conversation.messages.push({ role: 'user', content: message, at: stamp });
            conversation.updatedAt = stamp;
            save(conversation);
            const prompt = yield* system(conversation, message);
            let reply = '';
            const meta: ChatEvent = {
              type: 'meta',
              conversationId: conversation.id,
              provider: choice.provider,
              model: choice.model,
            };
            return one(meta).pipe(
              Stream.concat(
                providers
                  .stream({
                    provider: choice.provider,
                    model: choice.model,
                    system: prompt,
                    messages: conversation.messages
                      .slice(-24)
                      .map(({ role, content }) => ({ role, content })),
                  })
                  .pipe(
                    Stream.map((text): ChatEvent => {
                      reply += text;
                      return { type: 'delta', text };
                    }),
                    Stream.concat(
                      Stream.fromEffect(
                        Effect.sync((): ChatEvent => {
                          conversation.messages.push({
                            role: 'assistant',
                            content: reply,
                            reviewRuleId: request.reviewRuleId,
                            at: now(),
                          });
                          conversation.updatedAt = now();
                          save(conversation);
                          return { type: 'done' };
                        }),
                      ),
                    ),
                  ),
              ),
            );
          }).pipe(
            Effect.catch((error: { message: string }) =>
              Effect.succeed(one({ type: 'error', message: error.message })),
            ),
          ),
        ).pipe(
          Stream.catch((error: { message: string }) =>
            one({ type: 'error', message: error.message }),
          ),
        );

      return Assistant.of({
        chat,
        fix: Effect.fn('Assistant.fix')(function* (input) {
          const choice = yield* providers.choiceFor('fix');
          const result = yield* providers.complete({
            ...choice,
            system:
              'You rewrite text for a developer. Return only the rewritten text: no preamble, no explanation, no surrounding code fence. Keep the original language, Markdown structure and any frontmatter. Fix errors, tighten wording, keep every requirement.',
            messages: [
              {
                role: 'user',
                content: `${input.instruction ? `Instruction: ${input.instruction}\n` : ''}${input.kind ? `This is a ${input.kind}.\n` : ''}Text:\n${input.text.slice(0, 120_000)}`,
              },
            ],
          });
          return result.replace(/^```[\w-]*\n([\s\S]*?)\n```\s*$/u, '$1').trim();
        }),
        conversations: () =>
          Effect.sync(() =>
            store
              .list<Conversation>('chat')
              .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
              .map(({ messages: _messages, ...rest }) => rest),
          ),
        conversation: Effect.fn('Assistant.conversation')(function* (id: string) {
          const conversation = store.get<Conversation>('chat', id);
          if (!conversation) return yield* fail('That conversation no longer exists.');
          return conversation;
        }),
        removeConversation: (id) => Effect.sync(() => store.remove('chat', id)),
        applyEdit: Effect.fn('Assistant.applyEdit')(function* (
          target: string,
          content: string,
          revision: string,
        ) {
          const summary = yield* assets.get(target);
          if (!summary) return yield* fail('The proposed target is not in your library.');
          if (summary.kind === 'hook' || summary.kind === 'config')
            return yield* fail(
              'Hooks and settings files run code or grant permissions; edit them yourself in the Library.',
            );
          if (summary.documentId) {
            const document = yield* documents
              .read(target)
              .pipe(Effect.mapError((error) => fail(error.message)));
            if (!document.editable) return yield* fail('This document is read-only.');
            yield* documents
              .save(target, content, revision)
              .pipe(Effect.mapError((error) => fail(error.message)));
          } else if (summary.ruleId) {
            const ruleId = summary.ruleId;
            yield* Effect.try({
              try: () =>
                store.transaction(() => {
                  const rule = store.get<Rule>('rule', ruleId);
                  if (!rule || hash(JSON.stringify(rule)) !== revision)
                    throw new Error(
                      'The Directive changed since review. Reopen the proposal to compare.',
                    );
                  saveRule(store, { ...rule, content }, { expected: rule });
                  store.put('rule-backup', {
                    id: randomUUID(),
                    ruleId: rule.id,
                    rule,
                    createdAt: now(),
                  });
                }),
              catch: (error) =>
                fail(error instanceof Error ? error.message : 'Could not save the rule.'),
            });
          } else if (summary.entryId) {
            yield* Effect.try({
              try: () =>
                store.transaction(() => {
                  const entry = store.entry(summary.entryId!);
                  if (!entry || hash(JSON.stringify(entry)) !== revision)
                    throw new Error(
                      'The Skill changed since review. Reopen the proposal to compare.',
                    );
                  return reviseSkill(store, entry.id, { body: content });
                }),
              catch: (error) =>
                fail(error instanceof Error ? error.message : 'Could not save the Skill.'),
            });
          } else return yield* fail('This item cannot be edited.');
          return { ok: true as const };
        }, Effect.uninterruptible),
        currentContent: Effect.fn('Assistant.currentContent')(function* (target: string) {
          const summary = yield* assets.get(target);
          if (!summary) return yield* fail('The proposed target is not in your library.');
          const editable = summary.kind !== 'hook' && summary.kind !== 'config';
          if (summary.documentId) {
            const document = yield* documents
              .read(target)
              .pipe(Effect.mapError((error) => fail(error.message)));
            return {
              content: document.content,
              revision: document.digest,
              scope: document.scope,
              editable: editable && document.editable,
            };
          }
          if (summary.ruleId) {
            const rule = store.get<Rule>('rule', summary.ruleId);
            if (!rule) return yield* fail('Rule not found.');
            return {
              content: rule.content,
              scope: rule.scope,
              revision: hash(JSON.stringify(rule)),
              editable,
            };
          }
          const entry = summary.entryId && store.entry(summary.entryId);
          if (!entry) return yield* fail('Entry not found.');
          const body = entry.body;
          const revision = hash(JSON.stringify(entry));
          return {
            content: body.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, ''),
            revision,
            editable: entry.kind === 'skill',
          };
        }),
        createSkill: Effect.fn('Assistant.createSkill')(function* (input) {
          const entry = yield* Effect.try({
            try: () =>
              createCustomSkill(store, {
                name: input.name,
                description: input.description,
                body: input.body,
                tags: input.tags.slice(0, 30),
              }),
            catch: (error) =>
              fail(error instanceof Error ? error.message : 'Could not create the Skill.'),
          });
          const installed = input.install
            ? yield* installer
                .installSkill(entry.id, input.install)
                .pipe(Effect.mapError((error) => fail(error.message)))
            : undefined;
          return { entryId: entry.id, installed: [...(installed?.written ?? [])] };
        }, Effect.uninterruptible),
        createMcp: Effect.fn('Assistant.createMcp')(function* (input) {
          const entry = yield* Effect.try({
            try: () =>
              createMcpEntry(store, {
                name: input.name,
                mcp: { args: [], env: {}, headers: {}, ...input.definition },
                tags: ['assistant'],
              }),
            catch: (error) =>
              fail(error instanceof Error ? error.message : 'Could not save the MCP server.'),
          });
          return { entryId: entry.id };
        }, Effect.uninterruptible),
      });
    }),
  );
}

export type { Task };
