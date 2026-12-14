/** Discovery clients include tools without a project setup adapter. */
const names: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
  kiro: 'Kiro',
  grok: 'Grok CLI',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  cline: 'Cline',
  roo: 'Roo Code',
  factory: 'Factory',
  copilot: 'GitHub Copilot',
  continue: 'Continue',
  trae: 'Trae',
  goose: 'Goose',
  crush: 'Crush',
  aims: 'AIMS',
  t3: 'T3 Code',
  codebuddy: 'CodeBuddy',
  commandcode: 'Command Code',
  kilocode: 'Kilo Code',
  qwen: 'Qwen Code',
  zencoder: 'Zencoder',
  ollama: 'Ollama',
};

export function clientName(id: string): string {
  return Object.hasOwn(names, id) ? names[id]! : id;
}

/** A shared directory or a generic project file doesn't identify a client. */
export function discoveryClient(provider: string): string | undefined {
  const id = provider.replace(/-plugin$/, '');
  if (Object.hasOwn(names, id)) return id;
  if (id === 'github') return 'copilot';
  if (id === 'agent') return 'antigravity';
  return undefined;
}
