export const ignoredDirectories = new Set([
  'node_modules',
  '.git',
  'Pods',
  '.build',
  'build',
  'dist',
  '.next',
  '.expo',
  'DerivedData',
  'vendor',
  '.venv',
  'venv',
  'target',
  'coverage',
  '.local',
  '.sandbox',
  '.demo',
  'Carthage',
  '.gradle',
  '.bun',
  '.cache',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.turbo',
  '.yarn',
  'logs',
  'sessions',
  'transcripts',
]);

/** What the skills CLI leaves out when it installs or hashes a Skill folder. */
export const skillsCliSkippedFiles = new Set(['metadata.json']);
export const skillsCliSkippedFolders = new Set(['.git', '__pycache__', '__pypackages__']);

const skillContentFolders = new Set(['build', 'dist', 'vendor', 'target', 'coverage']);

/**
 * Names left out of a Skill folder snapshot: dependency, cache and private folders, but not build
 * output, which a Skill may run. Local scans and upstream imports share it so their hashes agree.
 */
export const skillFolderSkips = new Set([
  ...[...ignoredDirectories].filter((name) => !skillContentFolders.has(name)),
  ...skillsCliSkippedFolders,
  '.DS_Store',
]);

export const skillPaths: [string, string][] = [
  ['.agents/skills', 'agents'],
  ['.claude/skills', 'claude'],
  ['.codex/skills', 'codex'],
  ['.kiro/skills', 'kiro'],
  ['.opencode/skills', 'opencode'],
  ['.opencode/skill', 'opencode'],
  ['.agent/skills', 'antigravity'],
  ['.gemini/skills', 'gemini'],
  ['.cursor/skills', 'cursor'],
  ['.windsurf/skills', 'windsurf'],
  ['.cline/skills', 'cline'],
  ['.roo/skills', 'roo'],
  ['.factory/skills', 'factory'],
  ['.github/skills', 'copilot'],
  ['.continue/skills', 'continue'],
  ['.trae/skills', 'trae'],
  ['.goose/skills', 'goose'],
  ['.crush/skills', 'crush'],
  ['.grok/skills', 'grok'],
  ['.aims/skills', 'aims'],
  ['.ai/skills', 'custom'],
];
export const projectSkillPaths: [string, string][] = [...skillPaths, ['skills', 'custom']];
export const userSkillPaths: [string, string][] = [
  ['.grok/bundled/skills', 'grok'],
  ['.gemini/antigravity/global_skills', 'antigravity'],
  ['.gemini/antigravity-cli/global_skills', 'antigravity'],
  ['.gemini/antigravity-ide/global_skills', 'antigravity'],
  ['.config/agents/skills', 'agents'],
  ['.config/opencode/skills', 'opencode'],
  ['.config/opencode/skill', 'opencode'],
  ['.opencode/skill', 'opencode'],
  ['.config/crush/skills', 'crush'],
  ['.config/goose/skills', 'goose'],
  ['.codebuddy/skills', 'codebuddy'],
  ['.commandcode/skills', 'commandcode'],
  ['.kilocode/skills', 'kilocode'],
  ['.qwen/skills', 'qwen'],
  ['.zencoder/skills', 'zencoder'],
  ['.copilot/skills', 'copilot'],
];

export const instructionNames = new Set([
  'AGENTS.md',
  'AGENTS.override.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
  'GEMINI.md',
  'MEMORY.md',
  'MEMORY.local.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
]);
export const dependencyDirectories = new Set([
  'node_modules',
  '.git',
  'Pods',
  'DerivedData',
  'vendor',
  '.venv',
  'venv',
]);
export const privateRuntimeDirectories = new Set([
  'sessions',
  'transcripts',
  'history',
  'logs',
  'rollouts',
  'rollout_summaries',
  'backups',
  'runs',
  'meter',
]);

export const aiDirectoryNames = new Set([
  ...skillPaths.map(([path]) => path.split('/')[0]!),
  '.clinerules',
  '.vscode',
  '.mcp.json',
  '.ai',
  '.claude-plugin',
  '.codex-plugin',
  'skills',
  'SKILL.md',
  'opencode.json',
  'opencode.jsonc',
  'plugin.json',
]);

export interface AiConfigRoot {
  path: string;
  provider: string;
  origin: 'default' | 'aims' | 't3' | 'environment' | 'custom';
  memoryProjectName?: string;
}
