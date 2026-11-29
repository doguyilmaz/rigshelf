export type ProviderKind = 'cli' | 'api';

/** Ollama's own OLLAMA_HOST setting, defaulting to the local service. */
export function ollamaOrigin(): string {
  const host = process.env.OLLAMA_HOST?.trim();
  if (!host) return 'http://127.0.0.1:11434';
  const withScheme = /^https?:\/\//.test(host) ? host : `http://${host}`;
  return withScheme.replace(/\/+$/, '');
}
export type Task = 'chat' | 'fix' | 'create' | 'analyze';

export interface ProviderDefinition {
  id: string;
  label: string;
  kind: ProviderKind;
  /** CLI executable name. */
  command?: string;
  /** OpenAI-compatible base URL for API providers (Anthropic uses its own client). */
  baseUrl?: string;
  /** Keychain entry holding the API key; undefined when no key is needed. */
  secret?: string;
  /** Suggested models shown before a live list loads, cheapest first. */
  suggested: string[];
  /** A one-line note shown next to the provider. */
  note: string;
}

export const providerCatalog: ProviderDefinition[] = [
  {
    id: 'claude-cli',
    label: 'Claude Code',
    kind: 'cli',
    command: 'claude',
    suggested: ['haiku', 'sonnet', 'opus'],
    note: 'Uses your Claude Code login. Runs without tools or MCP servers.',
  },
  {
    id: 'codex-cli',
    label: 'Codex',
    kind: 'cli',
    command: 'codex',
    suggested: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.2-astra'],
    note: 'Uses your Codex login in a read-only sandbox.',
  },
  {
    id: 'opencode-cli',
    label: 'OpenCode',
    kind: 'cli',
    command: 'opencode',
    suggested: [],
    note: 'Any model OpenCode is configured for.',
  },
  {
    id: 'agy-cli',
    label: 'Antigravity',
    kind: 'cli',
    command: 'agy',
    suggested: [],
    note: 'Runs agy with strict tool permissions; file and shell tools are refused.',
  },
  {
    id: 'grok-cli',
    label: 'Grok CLI',
    kind: 'cli',
    command: 'grok',
    suggested: ['auto'],
    note: 'Runs one headless Grok prompt with tools set to never ask. Not yet verified with a live reply.',
  },
  {
    id: 'kiro-cli',
    label: 'Kiro',
    kind: 'cli',
    command: 'kiro-cli',
    suggested: [],
    note: 'Runs Kiro without trusting any tools. Not yet verified with a live reply.',
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    kind: 'cli',
    command: 'gemini',
    suggested: [],
    note: 'Uses your Gemini CLI login. Not yet verified with a live reply.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic API',
    kind: 'api',
    secret: 'anthropic',
    suggested: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
    note: 'Needs an Anthropic API key.',
  },
  {
    id: 'openai',
    label: 'OpenAI API',
    kind: 'api',
    baseUrl: 'https://api.openai.com/v1',
    secret: 'openai',
    suggested: [],
    note: 'Needs an OpenAI API key.',
  },
  {
    id: 'gemini',
    label: 'Gemini API',
    kind: 'api',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    secret: 'gemini',
    suggested: [],
    note: 'Needs a Google AI Studio key.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'api',
    baseUrl: 'https://openrouter.ai/api/v1',
    secret: 'openrouter',
    suggested: [],
    note: 'Needs an OpenRouter key.',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    kind: 'api',
    get baseUrl() {
      return `${ollamaOrigin()}/v1`;
    },
    suggested: [],
    note: 'Local models on this machine. Start Ollama first.',
  },
];

export const tasks: { id: Task; label: string; hint: string }[] = [
  { id: 'chat', label: 'Assistant chat', hint: 'Conversations in the Assistant' },
  { id: 'fix', label: 'Fix with AI', hint: 'Quick rewrites of a text you are editing' },
  {
    id: 'create',
    label: 'Creating assets',
    hint: 'Writing new Skills, MCP definitions and Plugins',
  },
];
