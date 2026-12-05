import {
  BookOpenText,
  Bot,
  Brain,
  Download,
  FileText,
  Link2,
  type LucideIcon,
  MessageSquare,
  Plug,
  Puzzle,
  ScrollText,
  Shapes,
  SlidersHorizontal,
  SquareSlash,
  TriangleAlert,
  Webhook,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { AssetKind, AssetSummary } from '../../src/services/asset-model';
import { ClientMark } from '../ClientMark';
import { clientLabel } from '../client-label';
import { countText } from '../format';
import { t } from '../i18n';
import { Tooltip } from '../Tooltip';

export const kindLabels: Record<AssetKind, string> = {
  skill: 'Skills',
  mcp: 'MCP',
  plugin: 'Plugins',
  agent: 'Agents',
  command: 'Commands',
  hook: 'Hooks',
  rule: 'Rules',
  instruction: 'Instructions',
  memory: 'Memories',
  config: 'Settings',
  resource: 'References',
};
export const kindNames: Record<AssetKind, string> = {
  skill: 'Skill',
  mcp: 'MCP server',
  plugin: 'Plugin',
  agent: 'Agent',
  command: 'Command',
  hook: 'Hook',
  rule: 'Rule',
  instruction: 'Instructions',
  memory: 'Memory',
  config: 'Settings file',
  resource: 'Reference',
};
export const kindIcons: Record<AssetKind, LucideIcon> = {
  skill: BookOpenText,
  mcp: Plug,
  plugin: Puzzle,
  agent: Bot,
  command: SquareSlash,
  hook: Webhook,
  rule: ScrollText,
  instruction: FileText,
  memory: Brain,
  config: SlidersHorizontal,
  resource: Link2,
};

export function where(asset: AssetSummary, projects: ProjectSummary[]): string {
  if (asset.provider && asset.scope === 'global')
    return t('{{tool}}, global', { tool: clientLabel(asset.provider) });
  if (asset.projectIds.length === 1) {
    const name = projects.find((project) => project.id === asset.projectIds[0])?.name;
    if (name) return asset.provider ? `${name}, ${clientLabel(asset.provider)}` : name;
  }
  if (asset.projectIds.length > 1) return countText(asset.projectIds.length, 'project');
  if (asset.scope === 'global') return t('Global');
  return t('Library only');
}

export function AssetRow({
  asset,
  projects,
  onOpen,
  onInstall,
  onAsk,
  onAddToKit,
  title,
  children,
}: {
  asset: AssetSummary;
  title?: string;
  children?: ReactNode;
  projects: ProjectSummary[];
  onOpen: () => void;
  onInstall?: () => void;
  onAsk?: () => void;
  onAddToKit?: () => void;
}): ReactNode {
  const Icon = kindIcons[asset.kind];
  return (
    <li className="rs-asset-item">
      <button type="button" className="rs-asset" onClick={onOpen} data-kind={asset.kind}>
        <span className="rs-asset-icon" title={t(kindNames[asset.kind])}>
          {title && asset.documentId && asset.provider ? (
            <ClientMark id={asset.provider} size={17} />
          ) : (
            <Icon size={16} aria-hidden />
          )}
        </span>
        <span className="rs-asset-text">
          <span className="rs-asset-name" translate="no">
            {title ?? asset.name}
            {asset.state === 'update' && <mark>{t('Update')}</mark>}
            {asset.state === 'edited' && <span className="rs-tag">{t('Edited')}</span>}
            {asset.flagged && (
              <TriangleAlert size={13} className="rs-flag" aria-label={t('Needs review')} />
            )}
          </span>
          <span className="rs-asset-desc">
            {asset.familyId
              ? [
                  asset.installCount
                    ? countText(asset.installCount, 'location')
                    : t('Library only'),
                  asset.projectIds.length ? countText(asset.projectIds.length, 'project') : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : asset.description || asset.path}
          </span>
        </span>
        {!title &&
          (() => {
            const realClients = (asset.providers ?? []).filter(
              (id) => id !== 'project' && id !== 'agents' && id !== 'custom',
            );
            return (
              <span className="rs-asset-meta">
                {realClients.length > 0 ? (
                  <span className="asset-client-marks">
                    <span className="sr-only">
                      {countText(realClients.length, 'client')}.{' '}
                      {realClients.map(clientLabel).join(', ')}
                    </span>
                    {realClients.slice(0, 4).map((id) => (
                      <Tooltip key={id} content={clientLabel(id)}>
                        <span className="client-chip small" aria-hidden="true">
                          <ClientMark id={id} size={18} />
                        </span>
                      </Tooltip>
                    ))}
                    {realClients.length > 4 && (
                      <Tooltip content={realClients.slice(4).map(clientLabel).join(', ')}>
                        <span className="client-chip small client-overflow" aria-hidden="true">
                          +{realClients.length - 4}
                        </span>
                      </Tooltip>
                    )}
                  </span>
                ) : (
                  <span>
                    {asset.providers?.length
                      ? asset.providers.map(clientLabel).join(', ')
                      : (asset.source?.name ?? where(asset, projects))}
                  </span>
                )}
                <small>
                  {asset.source ? where(asset, projects) : t(kindNames[asset.kind])}
                  {asset.versionCount > 1 && `, ${countText(asset.versionCount, 'version')}`}
                </small>
              </span>
            );
          })()}
      </button>
      {(onInstall || onAsk) && (
        <span className="rs-row-actions">
          {onInstall &&
            ((asset.kind === 'skill' && asset.entryId) ||
              (asset.documentId &&
                ['agent', 'command', 'rule', 'instruction', 'memory'].includes(asset.kind))) && (
              <button
                type="button"
                className="rs-icon-button"
                aria-label={
                  asset.kind === 'skill'
                    ? t('Install {{name}}', { name: asset.name })
                    : t('Copy {{name}} to a project', { name: asset.name })
                }
                title={
                  asset.kind === 'skill'
                    ? t('Install in a project or globally')
                    : t('Copy to a project')
                }
                onClick={onInstall}
              >
                <Download size={15} />
              </button>
            )}
          {onAddToKit && asset.entryId && (asset.kind === 'skill' || asset.kind === 'mcp') && (
            <button
              type="button"
              className="rs-icon-button"
              aria-label={t('Add {{name}} to a kit', { name: asset.name })}
              title={t('Add to a kit')}
              onClick={onAddToKit}
            >
              <Shapes size={15} />
            </button>
          )}
          {onAsk && (
            <button
              type="button"
              className="rs-icon-button"
              aria-label={t('Ask the assistant about {{name}}', { name: asset.name })}
              title={t('Ask the assistant')}
              onClick={onAsk}
            >
              <MessageSquare size={15} />
            </button>
          )}
        </span>
      )}
      {children}
    </li>
  );
}
