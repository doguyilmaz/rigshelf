import {
  BookOpenText,
  Bot,
  Brain,
  Download,
  FileText,
  FolderPlus,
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
import { copiesText, countText } from '../format';
import { t } from '../i18n';
import type { CurrentProject } from '../project-context';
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

const NAMED_PROJECTS = 3;

/** Names the projects a grouped asset is installed in, so same-named rows stay distinguishable. */
function usedIn(asset: AssetSummary, projects: ProjectSummary[]): string {
  const names = asset.projectIds.flatMap(
    (id) => projects.find((project) => project.id === id)?.name ?? [],
  );
  if (asset.scope === 'global') names.unshift(t('Global'));
  if (!names.length) return asset.installCount ? '' : t('Not installed');
  const shown = names.slice(0, NAMED_PROJECTS).join(', ');
  return names.length > NAMED_PROJECTS ? `${shown} +${names.length - NAMED_PROJECTS}` : shown;
}

export function where(asset: AssetSummary, projects: ProjectSummary[]): string {
  if (asset.provider && asset.scope === 'global')
    return t('{{tool}}, global', { tool: clientLabel(asset.provider) });
  if (asset.projectIds.length === 1) {
    const name = projects.find((project) => project.id === asset.projectIds[0])?.name;
    if (name) return asset.provider ? `${name}, ${clientLabel(asset.provider)}` : name;
  }
  if (asset.projectIds.length > 1) return countText(asset.projectIds.length, 'project');
  if (asset.scope === 'global') return t('Global');
  return t('Not installed');
}

export interface KitTarget {
  name: string;
  selected: boolean;
  add: () => void;
}

/** The add-to-kit action for a Skill or MCP row while a project is being set up. */
export function kitTarget(
  asset: AssetSummary,
  project?: CurrentProject,
  add?: (entryId: string) => void,
): KitTarget | undefined {
  const entryId = asset.entryId;
  if (!project || !add || !entryId || (asset.kind !== 'skill' && asset.kind !== 'mcp'))
    return undefined;
  return {
    name: project.name,
    selected: project.entryIds.includes(entryId),
    add: () => add(entryId),
  };
}

export function AssetRow({
  asset,
  projects,
  onOpen,
  onInstall,
  onAsk,
  onAddToKit,
  project,
  title,
  showKind = true,
  labelled = false,
  children,
}: {
  /** Shows each row action with its name, where the list is short enough to afford it. */
  labelled?: boolean;
  asset: AssetSummary;
  /** Off where the surrounding list already holds one kind. */
  showKind?: boolean;
  title?: string;
  children?: ReactNode;
  projects: ProjectSummary[];
  onOpen: () => void;
  onInstall?: () => void;
  onAsk?: () => void;
  onAddToKit?: () => void;
  /** The project being set up, when this row can join its kit. */
  project?: KitTarget;
}): ReactNode {
  const Icon = kindIcons[asset.kind];
  const place = where(asset, projects);
  const detail =
    (asset.description !== asset.name && asset.description) ||
    (asset.familyId
      ? usedIn(asset, projects) || copiesText(asset.installCount)
      : asset.path && asset.path !== asset.name
        ? asset.path
        : place);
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
          <span className="rs-asset-title">
            <span className="rs-asset-name" translate="no">
              <span className="rs-asset-label" title={title ?? asset.name}>
                {title ?? asset.name}
              </span>
              {asset.state === 'update' && <mark>{t('Update')}</mark>}
              {asset.state === 'edited' && <span className="rs-tag">{t('Edited')}</span>}
              {asset.flagged && (
                <span className="rs-tag rs-flag">
                  <TriangleAlert size={11} aria-hidden />
                  {t('Needs review')}
                </span>
              )}
            </span>
            {showKind && <span className="rs-asset-kind">{t(kindNames[asset.kind])}</span>}
          </span>
          <span className="rs-asset-desc" title={typeof detail === 'string' ? detail : undefined}>
            {detail}
          </span>
        </span>
        {!title &&
          (() => {
            const realClients = (asset.providers ?? []).filter(
              (id) => id !== 'project' && id !== 'agents' && id !== 'custom',
            );
            const origin = asset.providers?.length
              ? asset.providers.map(clientLabel).join(', ')
              : asset.source && asset.source.type !== 'local'
                ? asset.source.name
                : place;
            return (
              <span className="rs-asset-meta">
                {realClients.length > 0 ? (
                  <span className="asset-client-marks">
                    <span className="sr-only">
                      {countText(realClients.length, 'agent')}.{' '}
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
                  origin !== detail && <span>{origin}</span>
                )}
                <small>
                  {[
                    (asset.familyId && !asset.description) || place === detail || place === origin
                      ? ''
                      : (asset.familyId && usedIn(asset, projects)) || place,
                    asset.familyId && asset.installCount > 1 ? copiesText(asset.installCount) : '',
                    asset.versionCount > 1 ? countText(asset.versionCount, 'version') : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
            );
          })()}
      </button>
      {(onInstall || onAsk || project) && (
        <span className="rs-row-actions" data-labelled={labelled || undefined}>
          {project && (
            <button
              type="button"
              className="rs-icon-button"
              aria-label={t('Add {{name}} to the {{project}} kit', {
                name: asset.name,
                project: project.name,
              })}
              title={
                project.selected
                  ? t('Selected for the kit')
                  : t('Add to the {{project}} kit', { project: project.name })
              }
              disabled={project.selected}
              onClick={project.add}
            >
              <FolderPlus size={15} />
              {labelled && <span>{t('Add to kit')}</span>}
            </button>
          )}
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
                {labelled && (
                  <span>{t(asset.kind === 'skill' ? 'Install' : 'Copy to a project')}</span>
                )}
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
              {labelled && <span>{t('Add to a kit')}</span>}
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
              {labelled && <span>{t('Ask')}</span>}
            </button>
          )}
        </span>
      )}
      {children}
    </li>
  );
}
