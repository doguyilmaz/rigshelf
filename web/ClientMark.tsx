import { Cable, ChevronDown, Folder, FolderSymlink } from 'lucide-react';
import { clientLabel } from './client-label';
import { countText } from './format';

const marks = new Set([
  'aims',
  'anthropic',
  'antigravity',
  'claude',
  'cline',
  'codebuddy',
  'codex',
  'commandcode',
  'continue',
  'copilot',
  'cursor',
  'factory',
  'gemini',
  'gemini-api',
  'goose',
  'grok',
  'kilocode',
  'kiro',
  'ollama',
  'openai',
  'opencode',
  'openrouter',
  'qwen',
  'roo',
  't3',
  'trae',
  'windsurf',
  'zencoder',
]);

export function ClientMark({
  id,
  provider = false,
  size = 18,
}: {
  id: string;
  provider?: boolean;
  size?: number;
}) {
  const key =
    provider && id === 'gemini'
      ? 'gemini-api'
      : id === 'agy-cli'
        ? 'antigravity'
        : id.replace(/-(?:cli|plugin)$/, '');
  if (!marks.has(key)) {
    const Icon = key === 'agents' ? FolderSymlink : key === 'custom' ? Folder : Cable;
    return <Icon aria-hidden="true" className="client-mark" width={size} height={size} />;
  }
  return (
    <svg aria-hidden="true" focusable="false" className="client-mark" width={size} height={size}>
      <use href={`/client-marks.svg#${key}`} />
    </svg>
  );
}

export function ClientGroup({ clients }: { clients: readonly string[] }) {
  const ids = [...new Set(clients)].sort((a, b) => clientLabel(a).localeCompare(clientLabel(b)));
  const names = ids.map(clientLabel).join(', ');
  const labels = ids.map((id) => (
    <span key={id} className="client-signature">
      <ClientMark id={id} size={16} />
      {clientLabel(id)}
    </span>
  ));
  if (ids.length <= 2) return <span className="client-names">{labels}</span>;
  return (
    <details className="client-group">
      <summary title={names}>
        <span className="sr-only">
          {countText(ids.length, 'client')}. {names}
        </span>
        <span className="client-marks" aria-hidden="true">
          {ids.slice(0, 3).map((id) => (
            <span key={id} title={clientLabel(id)}>
              <ClientMark id={id} />
            </span>
          ))}
          {ids.length > 3 && <small>+{ids.length - 3}</small>}
          <ChevronDown size={12} />
        </span>
      </summary>
      <span className="client-names">{labels}</span>
    </details>
  );
}
