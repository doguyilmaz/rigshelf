import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { redact } from '../../core/safety';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CliInvocation {
  args: string[];
  /** Extra environment for this run. */
  env?: Record<string, string>;
  /** Files written into the private run folder first, such as a deny-all tool policy. */
  files?: Record<string, string>;
  stdin?: string;
  /** Returns the text a stdout line contributes, or undefined to skip it. */
  parse?: (line: string) => string | undefined;
}

const MAX_PROMPT = 400_000;
/** Linux caps one argv string at 128 KiB; prompts passed as arguments stay well below it. */
const MAX_ARGV_PROMPT = 60_000;

/**
 * CLI runners are stateless, so the whole conversation travels in one prompt. When it is too
 * long, the oldest turns are dropped; the system text is always kept whole.
 */
export function transcript(messages: ChatMessage[], system?: string, limit = MAX_PROMPT): string {
  const header = system ? `${system}\n\n# Conversation\n\n` : '';
  const footer = system || messages.length > 1 ? '\n\nAssistant:' : '';
  const budget = Math.max(0, limit - header.length - footer.length);
  const turns = messages.map(
    (message) => `${message.role === 'user' ? 'User' : 'Assistant'}:\n${message.content}`,
  );
  let body = !system && messages.length === 1 ? messages[0].content : turns.join('\n\n');
  while (body.length > budget && turns.length > 1) {
    turns.shift();
    body = turns.join('\n\n');
  }
  if (body.length > budget) body = body.slice(body.length - budget);
  const prompt = `${header}${body}${footer}`;
  // A prompt passed as an argument must never look like a command-line flag.
  return prompt.startsWith('-') ? `\n${prompt}` : prompt;
}

function json(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function claudeParser(): (line: string) => string | undefined {
  let streamed = false;
  return (line) => {
    const event = json(line);
    if (!event) return undefined;
    const inner = event.event as Record<string, unknown> | undefined;
    const delta = inner?.delta as Record<string, unknown> | undefined;
    if (
      event.type === 'stream_event' &&
      inner?.type === 'content_block_delta' &&
      delta?.type === 'text_delta'
    ) {
      streamed = true;
      return String(delta.text ?? '');
    }
    if (event.type === 'result' && !streamed && typeof event.result === 'string')
      return event.result;
    return undefined;
  };
}

function codexParser(line: string): string | undefined {
  const event = json(line);
  const item = event?.item as Record<string, unknown> | undefined;
  if (
    event?.type === 'item.completed' &&
    item?.type === 'agent_message' &&
    typeof item.text === 'string'
  )
    return `${item.text}\n`;
  return undefined;
}

function opencodeParser(line: string): string | undefined {
  const event = json(line);
  if (!event) return line ? `${line}\n` : undefined;
  const part = event.part as Record<string, unknown> | undefined;
  if (event.type === 'text' && typeof part?.text === 'string') return part.text;
  return undefined;
}

export function cliInvocation(
  providerId: string,
  model: string,
  messages: ChatMessage[],
  system: string,
): CliInvocation {
  const viaStdin = providerId === 'claude-cli' || providerId === 'codex-cli';
  const prompt = transcript(
    messages,
    providerId === 'claude-cli' ? undefined : system,
    viaStdin ? MAX_PROMPT : MAX_ARGV_PROMPT,
  );
  const withModel = (flag: string) => (model ? [flag, model] : []);
  switch (providerId) {
    case 'claude-cli':
      return {
        args: [
          '-p',
          ...withModel('--model'),
          '--output-format',
          'stream-json',
          '--include-partial-messages',
          '--verbose',
          '--tools',
          '',
          '--strict-mcp-config',
          '--mcp-config',
          '{"mcpServers":{}}',
          '--no-session-persistence',
          '--disable-slash-commands',
          '--system-prompt',
          system,
        ],
        stdin: prompt,
        parse: claudeParser(),
      };
    case 'codex-cli':
      return {
        args: [
          'exec',
          '--json',
          ...withModel('-m'),
          '-s',
          'read-only',
          '--skip-git-repo-check',
          '--ephemeral',
          '-c',
          'model_reasoning_effort="low"',
          '-',
        ],
        stdin: prompt,
        parse: codexParser,
      };
    case 'opencode-cli':
      return {
        args: ['run', ...withModel('-m'), '--format', 'json', prompt],
        parse: opencodeParser,
        files: {
          'opencode.json': JSON.stringify({
            $schema: 'https://opencode.ai/config.json',
            permission: {
              edit: 'deny',
              bash: 'deny',
              webfetch: 'deny',
              external_directory: 'deny',
            },
            tools: { write: false, edit: false, bash: false, patch: false, webfetch: false },
          }),
        },
      };
    case 'agy-cli':
      return {
        args: [
          '-p',
          prompt,
          ...withModel('--model'),
          '--output-format',
          'text',
          '--sandbox',
          '--disable-slash-commands',
          '--settings',
          JSON.stringify({
            toolPermission: 'strict',
            permissions: { allow: [], deny: ['command(*)'] },
          }),
        ],
      };
    case 'grok-cli':
      return { args: ['-p', prompt, ...withModel('-m'), '--permission-mode', 'dontAsk'] };
    case 'kiro-cli':
      return {
        args: ['chat', '--no-interactive', '--trust-tools=', ...withModel('--model'), prompt],
      };
    case 'gemini-cli':
      return { args: ['-p', prompt, ...withModel('-m'), '--approval-mode', 'default'] };
    default:
      throw new Error(`Unknown CLI provider: ${providerId}`);
  }
}

const ENV_PASSTHROUGH = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TERM',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'OPENCODE_CONFIG_DIR',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
];

export function cliEnvironment(): Record<string, string> {
  const environment: Record<string, string> = { NO_COLOR: '1' };
  for (const name of ENV_PASSTHROUGH) if (process.env[name]) environment[name] = process.env[name]!;
  return environment;
}

const TIMEOUT_MS = 5 * 60_000;

const AIMS_PROVIDERS: Record<string, { name: string; pin: string }> = {
  claude: { name: 'claude', pin: 'CLAUDE_CONFIG_DIR' },
  codex: { name: 'codex', pin: 'CODEX_HOME' },
};

/**
 * The program and leading arguments that start a CLI. With AIMS installed and a profile for that
 * CLI, it runs through `aims <cli>` so the active account is used, as in the owner's shell; an
 * explicit CLAUDE_CONFIG_DIR or CODEX_HOME still pins the profile directly.
 */
export function cliLauncher(
  command: string,
  environment: NodeJS.ProcessEnv = process.env,
  home = environment.HOME ?? homedir(),
): string[] {
  const aims = AIMS_PROVIDERS[command];
  if (
    aims &&
    !environment[aims.pin] &&
    Bun.which('aims', { PATH: environment.PATH ?? '' }) &&
    existsSync(join(home, '.aims/profiles', aims.name))
  )
    return ['aims', aims.name];
  return [command];
}

/** The message a CLI reported as a JSON event on stdout, such as Codex `error`/`turn.failed`. */
function reportedError(line: string): string | undefined {
  const event = json(line);
  if (!event) return undefined;
  if (event.type === 'error' && typeof event.message === 'string') return event.message;
  const error = event.error as Record<string, unknown> | undefined;
  if (typeof error?.message === 'string') return error.message;
  if (event.is_error === true && typeof event.result === 'string') return event.result;
  return undefined;
}

/** Streams the text a CLI produces; killing the process when the consumer stops. */
export async function* runCli(
  launch: string[],
  invocation: CliInvocation,
  cwd: string,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  for (const [name, content] of Object.entries(invocation.files ?? {}))
    await Bun.write(`${cwd}/${name}`, content);
  const child = Bun.spawn([...launch, ...invocation.args], {
    cwd,
    env: { ...cliEnvironment(), ...invocation.env },
    stdin: invocation.stdin === undefined ? 'ignore' : 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
  const abort = () => child.kill();
  signal?.addEventListener('abort', abort);
  let produced = false;
  let failure: string | undefined;
  try {
    if (invocation.stdin !== undefined && child.stdin) {
      child.stdin.write(invocation.stdin);
      await child.stdin.end();
    }
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of child.stdout) {
      const text = decoder.decode(chunk, { stream: true });
      if (!invocation.parse) {
        produced = true;
        yield text;
        continue;
      }
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        failure = reportedError(line.trim()) ?? failure;
        const delta = invocation.parse(line.trim());
        if (delta) {
          produced = true;
          yield delta;
        }
      }
    }
    if (invocation.parse && buffer.trim()) {
      const delta = invocation.parse(buffer.trim());
      if (delta) {
        produced = true;
        yield delta;
      }
    }
    const code = await child.exited;
    if (code !== 0 && !produced) {
      const stderr = redact(await new Response(child.stderr).text())
        .trim()
        .slice(-500);
      throw new Error(
        (failure && redact(failure)) || stderr || `${launch.join(' ')} exited with code ${code}.`,
      );
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (child.exitCode === null) child.kill();
  }
}

/** Parses `name<TAB>label` or `name   extra` lines from a CLI's model listing. */
export function parseModelList(output: string): string[] {
  const models = new Set<string>();
  for (const raw of output.split('\n')) {
    const line = raw.trim().replace(/^[*-]\s+/, '');
    if (!line || /^(fetching|available|models?\b|usage)/i.test(line)) continue;
    if (/[.:]$/.test(line) || /^\S+ \S+:\s/.test(line)) continue;
    const id = line.split(/\s+/)[0];
    if (/^[\w./:@#-]{2,120}$/.test(id)) models.add(id);
  }
  return [...models].slice(0, 500);
}

export const modelListCommands: Record<string, string[]> = {
  'opencode-cli': ['models'],
  'agy-cli': ['models'],
  'grok-cli': ['models'],
  'kiro-cli': ['chat', '--list-models'],
};
