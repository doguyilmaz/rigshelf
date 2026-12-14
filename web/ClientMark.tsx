import { Cable, Folder, FolderSymlink } from 'lucide-react';
import { useState } from 'react';
import { clientLabel } from './client-label';
import { countText } from './format';
import { Tooltip } from './Tooltip';

const marks = new Set([
  'aims',
  'anthropic',
  'antigravity',
  'claude',
  'cline',
  'codebuddy',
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
  const client =
    provider && id === 'gemini'
      ? 'gemini-api'
      : id === 'agy-cli'
        ? 'antigravity'
        : id.replace(/-(?:cli|plugin)$/, '');
  const key = client === 'codex' ? 'openai' : client;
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

export function ClientGroup({
  clients,
  maxVisible = 4,
  size = 22,
}: {
  clients: readonly string[];
  maxVisible?: number;
  size?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const ids = [...new Set(clients)].sort((a, b) => clientLabel(a).localeCompare(clientLabel(b)));
  const names = ids.map(clientLabel).join(', ');
  const visible = expanded ? ids : ids.slice(0, maxVisible);
  const hidden = expanded ? [] : ids.slice(maxVisible);
  return (
    <span className="client-group" data-expanded={expanded || undefined}>
      <span className="sr-only">
        {countText(ids.length, 'agent')}. {names}
      </span>
      <span className="client-marks">
        {visible.map((id) => {
          const label = clientLabel(id);
          return (
            <Tooltip key={id} content={label}>
              <button type="button" className="client-chip" aria-label={label}>
                <ClientMark id={id} size={size} />
              </button>
            </Tooltip>
          );
        })}
        {hidden.length > 0 && (
          <Tooltip
            content={
              <span className="rs-tooltip-list">
                {hidden.map((id) => (
                  <span key={id} className="rs-tooltip-list-item">
                    <ClientMark id={id} size={15} />
                    <span>{clientLabel(id)}</span>
                  </span>
                ))}
              </span>
            }
          >
            <button
              type="button"
              className="client-chip client-overflow"
              aria-expanded={false}
              aria-label={`${countText(hidden.length, 'agent')}: ${hidden.map(clientLabel).join(', ')}`}
              onClick={() => setExpanded(true)}
            >
              +{hidden.length}
            </button>
          </Tooltip>
        )}
      </span>
    </span>
  );
}
