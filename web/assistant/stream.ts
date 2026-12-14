import type { ChatEvent } from '../../src/services/ai/Assistant';
import { accessToken } from '../api';

export async function streamChat(
  body: Record<string, unknown>,
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch('/api/v2/ai/chat', {
    method: 'POST',
    signal,
    headers: { 'x-rigshelf-token': accessToken(), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const text = await response.text();
    throw new Error(text || `Request failed (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line) as ChatEvent);
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer) as ChatEvent);
}

export type Block =
  | { type: 'text'; text: string }
  | { type: 'code'; language: string; text: string }
  | { type: 'edit'; target: string; content: string }
  | {
      type: 'create';
      kind: string;
      name: string;
      description: string;
      body: string;
      tags: string[];
    }
  | { type: 'create-mcp'; name: string; description: string; definition: Record<string, unknown> }
  | { type: 'create-plugin'; name: string; description: string; skills: string[] }
  | { type: 'invalid'; language: string; text: string };

/** Splits a reply into prose, code and the proposals the Assistant can make. */
export function parseReply(reply: string): Block[] {
  const blocks: Block[] = [];
  const fence = /```([\w-]*)\n([\s\S]*?)(?:\n```|$)/g;
  let last = 0;
  for (const match of reply.matchAll(fence)) {
    const before = reply.slice(last, match.index);
    if (before.trim()) blocks.push({ type: 'text', text: before });
    const [, language, text] = match;
    if (language === 'rigshelf-edit' || language === 'rigshelf-create') {
      try {
        const value = JSON.parse(text) as Record<string, unknown>;
        if (
          language === 'rigshelf-edit' &&
          typeof value.target === 'string' &&
          typeof value.content === 'string'
        )
          blocks.push({ type: 'edit', target: value.target, content: value.content });
        else if (
          language === 'rigshelf-create' &&
          value.kind === 'mcp' &&
          typeof value.name === 'string' &&
          value.definition &&
          typeof value.definition === 'object'
        )
          blocks.push({
            type: 'create-mcp',
            name: value.name,
            description: String(value.description ?? ''),
            definition: value.definition as Record<string, unknown>,
          });
        else if (
          language === 'rigshelf-create' &&
          value.kind === 'plugin' &&
          typeof value.name === 'string' &&
          Array.isArray(value.skills)
        )
          blocks.push({
            type: 'create-plugin',
            name: value.name,
            description: String(value.description ?? ''),
            skills: value.skills.map(String),
          });
        else if (language === 'rigshelf-create' && typeof value.name === 'string')
          blocks.push({
            type: 'create',
            kind: String(value.kind ?? 'skill'),
            name: value.name,
            description: String(value.description ?? ''),
            body: String(value.body ?? ''),
            tags: Array.isArray(value.tags) ? value.tags.map(String) : [],
          });
        else blocks.push({ type: 'invalid', language, text });
      } catch {
        blocks.push({ type: 'invalid', language, text });
      }
    } else blocks.push({ type: 'code', language, text });
    last = match.index + match[0].length;
  }
  if (reply.slice(last).trim()) blocks.push({ type: 'text', text: reply.slice(last) });
  return blocks;
}
