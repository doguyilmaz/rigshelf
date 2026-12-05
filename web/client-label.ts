import { clientName } from '../src/core/client-names';
import { countText } from './format';
import { t } from './i18n';

export function clientLabel(id: string): string {
  if (id === 'project') return t('Project');
  if (id === 'agents') return t('Shared agent folder');
  if (id === 'custom') return t('Custom folder');
  if (id.endsWith('-plugin')) return `${clientName(id.slice(0, -7))} Plugin`;
  return clientName(id);
}

export function clientSummary(ids: readonly string[]) {
  const clients = ids.filter((id) => id !== 'agents' && id !== 'custom');
  return clients.length > 2 ? countText(clients.length, 'client') : ids.map(clientLabel).join(', ');
}
