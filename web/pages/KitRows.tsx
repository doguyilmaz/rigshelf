import { Check } from 'lucide-react';
import type { Entry } from '../../src/core/model';
import { PRESERVED_REASON } from '../../src/core/recommend';
import { Badge } from '../components';
import { t } from '../i18n';

/** Why setup suggests an item, in words a person reads; the recommender's reasons are stable identifiers. */
export function reasonText(reason: string, kitName: (id: string) => string = (id) => id): string {
  const kit = /^Included by ([^:]+): /.exec(reason);
  if (kit) return t('Part of the {{kit}} kit', { kit: kitName(kit[1]!) });
  const dependency = /^Detected dependency: (.+)$/.exec(reason);
  if (dependency) return t('This project uses {{name}}', { name: dependency[1] });
  const term = /^Matches requirement: (.+)$/.exec(reason);
  if (term) return t('Matches “{{term}}” in your description', { term: term[1] });
  if (reason === 'Explicit preset selection') return t('Picked for this kit');
  return t(reason);
}

export function KitRow({
  entry,
  selected,
  toggle,
  inspect,
  reason,
  kitName,
}: {
  entry: Omit<Entry, 'body'>;
  selected: boolean;
  toggle: () => void;
  inspect: () => void;
  reason?: string;
  kitName?: (id: string) => string;
}) {
  const flagged = entry.findings.some((finding) => finding.level !== 'info');
  const inProject = reason === PRESERVED_REASON;
  return (
    <div className={`kit-entry ${selected ? 'selected' : ''}`}>
      <button type="button" className="capability-row" onClick={toggle} aria-pressed={selected}>
        <span className="checkbox">{selected && <Check size={12} />}</span>
        <div>
          <strong>{entry.name}</strong>
          <span>
            {(!inProject && reason && reasonText(reason, kitName)) ||
              entry.description.slice(0, 140)}
          </span>
        </div>
        {flagged && (
          <Badge
            tone={entry.findings.some((finding) => finding.level === 'block') ? 'red' : 'amber'}
          >
            {t('Needs review')}
          </Badge>
        )}
        {inProject && <Badge tone="green">{t('Already in this project')}</Badge>}
        {selected && !inProject && <Badge>{t('Will be added')}</Badge>}
        <Badge>{entry.kind === 'skill' ? 'Skill' : 'MCP'}</Badge>
      </button>
      <button
        type="button"
        className="inline-button kit-inspect"
        onClick={inspect}
        aria-label={t('Inspect {{name}}', { name: entry.name })}
      >
        {t('Inspect')}
      </button>
    </div>
  );
}
