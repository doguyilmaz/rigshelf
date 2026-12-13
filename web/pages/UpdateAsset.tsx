import {
  ArrowDownToLine,
  ArrowRight,
  BookOpenText,
  Check,
  ChevronDown,
  CircleHelp,
  Folder,
  GitCompareArrows,
  GitFork,
  Link2,
  Plug,
  Settings2,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import type { InstallStatus } from '../../src/api/schemas';
import type { ProjectSummary } from '../../src/core/workbench-state';
import { formatDay, shortPath } from '../api';
import { ClientGroup, ClientMark } from '../ClientMark';
import { clientLabel } from '../client-label';
import { Button } from '../components';
import { countText } from '../format';
import { t } from '../i18n';
import { UpdatePreview } from './UpdateChanges';
import {
  type AssetUpdates,
  clientList,
  eligibleFolders,
  type InstalledVersion,
  isHash,
  locationScope,
  type SourceVersions,
  shortRevision,
  type UpdateSelection,
} from './update-versions';

const NAMED_CLIENTS = 3;

const outcomes = {
  update: {
    label: 'Will update',
    icon: ArrowDownToLine,
    note: 'An unchanged copy of an older version. Updating replaces it, and you can undo right after.',
  },
  edited: {
    label: 'Edited here, kept as is',
    icon: GitFork,
    note: 'This copy was changed on this machine, so updates skip it.',
  },
  unknown: {
    label: 'Not confirmed, kept as is',
    icon: CircleHelp,
    note: 'It has the same name, but nothing links this copy to that source, so updates skip it.',
  },
  conflict: {
    label: 'Changed since the last scan',
    icon: TriangleAlert,
    note: 'Scan again to verify this folder before updating.',
  },
  current: {
    label: 'Up to date',
    icon: Check,
    note: 'Already on the newest version.',
  },
};

function Clients({ locations }: { locations: readonly InstallStatus[] }) {
  const ids = [...new Set(locations.map((location) => location.provider))];
  return (
    <>
      <ClientGroup clients={ids} />
      {ids.length <= NAMED_CLIENTS && (
        <span className="rs-client-names">{clientList(locations)}</span>
      )}
    </>
  );
}

function VersionRow({
  version,
  projects,
  onCompare,
  latestRevision,
}: {
  version: InstalledVersion;
  projects: ProjectSummary[];
  onCompare?: () => void;
  latestRevision?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const locations = version.folders.flatMap((folder) => folder.locations);
  const scopes = new Map<string | null, InstallStatus[]>();
  for (const location of locations) {
    const scoped = scopes.get(location.projectId) ?? [];
    scoped.push(location);
    scopes.set(location.projectId, scoped);
  }
  const { icon: Icon, label, note } = outcomes[version.state];
  const ref = version.revision ?? version.digest;
  const comparable = version.state === 'edited' || version.state === 'unknown';
  return (
    <li className="rs-version-row" data-state={version.state}>
      <div className="rs-version-line">
        <Icon size={16} className="rs-version-symbol" aria-hidden />
        <div className="rs-version-info">
          <div className="rs-version-title">
            <strong>{t(label)}</strong>
            {!isHash(ref) && (
              <span className="rs-version-ref">
                <code title={ref}>{shortRevision(ref)}</code>
                {version.state === 'update' && latestRevision && !isHash(latestRevision) && (
                  <>
                    <ArrowRight size={12} aria-label={t('Newest version')} />
                    <code title={latestRevision}>{shortRevision(latestRevision)}</code>
                  </>
                )}
              </span>
            )}
          </div>
          <p className="rs-version-note">
            {t(note)}
            {comparable &&
              onCompare &&
              ` ${t('Compare to see how it differs before replacing it.')}`}
          </p>
          {Array.from(scopes, ([key, scoped]) => (
            <div key={key ?? ''} className="rs-version-clients">
              <b>{locationScope(scoped[0]!, projects)}</b>
              <Clients locations={scoped} />
            </div>
          ))}
          <button
            type="button"
            className="rs-path-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown size={12} aria-hidden />
            {t('Show where: {{folders}}', {
              folders: countText(version.folders.length, 'folder'),
            })}
          </button>
        </div>
        {onCompare && (
          <Button variant="ghost" onClick={onCompare}>
            <GitCompareArrows size={14} aria-hidden /> {t('Compare')}
          </Button>
        )}
      </div>
      {expanded && (
        <ul className="rs-folder-list">
          {version.folders.map((folder) => (
            <li key={folder.path}>
              <div>
                <Folder size={14} aria-hidden />
                <code>{shortPath(folder.path)}</code>
              </div>
              {folder.locations.map((location) => (
                <div className="rs-client-path" key={location.path}>
                  {location.path !== folder.path && <Link2 size={12} aria-hidden />}
                  <span className="client-signature">
                    <ClientMark id={location.provider} size={14} />
                    {clientLabel(location.provider)}
                  </span>
                  {location.path !== folder.path && <code>{shortPath(location.path)}</code>}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

interface Actions {
  projects: ProjectSummary[];
  projectId?: string;
  busy: boolean;
  autoKeys: readonly string[];
  globalAuto: boolean;
  savingPolicy: boolean;
  onApply: (paths: string[]) => void;
  onSelect: (selection: UpdateSelection) => void;
  onAuto: (key: string, enabled: boolean) => void;
}

function sourceName(source: SourceVersions) {
  return source.group.source?.name ?? t('Unknown source');
}

/** One sentence for why this asset is listed. */
function headline(source: SourceVersions, grouped = false): string {
  const name = source.group.source?.name;
  if (!name) return t('No known source for this copy');
  const states = new Set(source.versions.map((version) => version.state));
  if (states.has('update')) {
    const saved = source.group.latestUpdatedAt;
    const since = saved && t('available since {{date}}', { date: formatDay(saved) });
    if (grouped) return since ? t('Newer version {{since}}', { since }) : t('Newer version');
    return [t('New version from {{source}}', { source: name }), since].filter(Boolean).join(' · ');
  }
  if (states.has('edited'))
    return t('Edited on this machine, differs from {{source}}', { source: name });
  if (states.has('unknown'))
    return t('Same name as an item in {{source}}, not confirmed', { source: name });
  if (states.has('conflict')) return t('Changed since the last scan');
  return t('Up to date with {{source}}', { source: name });
}

function scopeSummary(locations: readonly InstallStatus[], projects: ProjectSummary[]) {
  const projectIds = new Set(
    locations.filter((item) => item.scope === 'project').map((item) => item.projectId),
  );
  return [
    locations.some((item) => item.scope === 'global') ? t('Global') : '',
    projectIds.size === 1
      ? locationScope(locations.find((item) => item.scope === 'project')!, projects)
      : projectIds.size
        ? countText(projectIds.size, 'project')
        : '',
  ]
    .filter(Boolean)
    .join(' + ');
}

/** From which version to which, and where, for the copies an update would replace. */
function Route({
  source,
  projects,
  projectId,
}: {
  source: SourceVersions;
  projects: ProjectSummary[];
  projectId?: string;
}) {
  const ready = source.versions.filter((version) => version.state === 'update');
  if (!ready.length) return null;
  const locations = ready
    .flatMap((version) => version.folders.flatMap((folder) => folder.locations))
    .filter((location) => !projectId || location.projectId === projectId);
  const kept = source.versions
    .filter((version) => version.state !== 'update' && version.state !== 'current')
    .reduce((sum, version) => sum + version.folders.length, 0);
  const clients = [...new Set(locations.map((location) => location.provider))];
  const from = ready.length === 1 ? ready[0]!.revision : undefined;
  const to = source.group.latestRevision;
  const named = Boolean(from && to && !isHash(from) && !isHash(to));
  return (
    <small className="rs-update-route">
      {named ? (
        <span className="rs-version-ref">
          <code>{from}</code>
          <ArrowRight size={12} aria-label={t('Newest version')} />
          <code>{to}</code>
        </span>
      ) : (
        ready.length > 1 && <span>{countText(ready.length, 'older version')}</span>
      )}
      {locations.length > 0 && (
        <span>
          {clients.length <= NAMED_CLIENTS
            ? clientList(locations)
            : countText(clients.length, 'agent')}{' '}
          · {scopeSummary(locations, projects)}
        </span>
      )}
      {kept > 0 && (
        <span>
          {t(kept === 1 ? '1 other copy kept as is' : '{{count}} other copies kept as is', {
            count: kept,
          })}
        </span>
      )}
    </small>
  );
}

export function UpdateAsset({
  asset,
  projects,
  projectId,
  busy,
  autoKeys,
  globalAuto,
  savingPolicy,
  onApply,
  onSelect,
  onAuto,
  grouped = false,
}: Actions & { asset: AssetUpdates; grouped?: boolean }) {
  const [open, setOpen] = useState(false);
  const oneSource = asset.sources.length === 1;
  const sourceCount = new Set(asset.sources.flatMap(({ group }) => group.source?.id ?? [])).size;
  const locations = asset.sources.flatMap(({ group }) => group.installs);
  const Icon = asset.kind === 'skill' ? BookOpenText : Plug;
  const previewFor = (source: SourceVersions) =>
    asset.kind === 'skill' && source.group.latestId
      ? source.versions
          .filter((version) => version.state === 'update')
          .flatMap((version) => version.folders.flatMap((folder) => folder.locations))
          .find((location) => !projectId || location.projectId === projectId)
      : undefined;
  const previewable = oneSource && !!asset.sources[0] && !!previewFor(asset.sources[0]);
  const previewFirst = !open && previewable;
  const updateButton = (sources: SourceVersions[]) => {
    const ready = eligibleFolders(sources, projectId);
    return (
      ready.count > 0 && (
        <Button
          variant="secondary"
          disabled={busy}
          aria-description={asset.name}
          onClick={() => (previewFirst ? setOpen(true) : onApply(ready.paths))}
        >
          {previewFirst
            ? t('Review update')
            : ready.count === 1
              ? t('Update')
              : t('Update {{count}} copies', { count: ready.count })}
        </Button>
      )
    );
  };
  return (
    <li className="rs-update" data-open={open}>
      <div className="rs-update-head">
        <button
          type="button"
          className="rs-update-toggle"
          aria-expanded={open}
          onClick={(event) => {
            if (event.detail < 2) setOpen(!open);
          }}
        >
          <span className="rs-update-icon">
            <Icon size={19} aria-hidden />
          </span>
          <span className="rs-update-identity">
            <strong>{asset.name}</strong>
            <small>
              {oneSource
                ? headline(asset.sources[0]!, grouped)
                : `${countText(sourceCount, 'source')} · ${scopeSummary(locations, projects)}`}
            </small>
            {oneSource && (
              <Route source={asset.sources[0]!} projects={projects} projectId={projectId} />
            )}
          </span>
          <ChevronDown className="rs-disclosure" size={16} aria-hidden />
        </button>
        {oneSource && !(open && previewable) && updateButton(asset.sources)}
      </div>
      {open && (
        <div className="rs-update-body">
          {asset.sources.map((source) => {
            const preview = previewFor(source);
            return (
              <section className="rs-update-source-section" key={source.group.key}>
                {!oneSource && (
                  <div className="rs-update-source-head">
                    <span className="rs-update-identity">
                      <strong>{sourceName(source)}</strong>
                      <small>{headline(source)}</small>
                      <Route source={source} projects={projects} projectId={projectId} />
                    </span>
                    {updateButton([source])}
                  </div>
                )}
                {preview && (
                  <div className="rs-update-part">
                    <h3>{t('What changes')}</h3>
                    <UpdatePreview install={preview} source={source.group} />
                    {previewable && (
                      <div className="rs-update-apply">{updateButton(asset.sources)}</div>
                    )}
                  </div>
                )}
                <div className="rs-update-part">
                  <h3>{t('Copies on this machine')}</h3>
                  <ul className="rs-update-versions">
                    {source.versions.map((version) => {
                      const comparable = version.folders.filter(
                        (folder) => folder.state !== 'current' && folder.state !== 'conflict',
                      );
                      return (
                        <VersionRow
                          key={`${version.state}:${version.digest}`}
                          version={version}
                          projects={projects}
                          latestRevision={source.group.latestRevision}
                          onCompare={
                            asset.kind === 'skill' && source.group.latestId && comparable.length > 0
                              ? () =>
                                  onSelect({
                                    source: source.group,
                                    version: { ...version, folders: comparable },
                                  })
                              : undefined
                          }
                        />
                      );
                    })}
                  </ul>
                </div>
                {asset.kind === 'mcp' ? (
                  <a href="#setup" className="rs-update-setup">
                    {t('Update MCP through project setup')}
                  </a>
                ) : (
                  source.versions.some(
                    (version) =>
                      version.state === 'update' ||
                      version.state === 'edited' ||
                      version.state === 'current',
                  ) && (
                    <details className="rs-update-options">
                      <summary>
                        <Settings2 size={13} aria-hidden />
                        {t('Update settings')}
                      </summary>
                      <label className="rs-check">
                        <input
                          type="checkbox"
                          checked={globalAuto || autoKeys.includes(source.group.key)}
                          disabled={globalAuto || savingPolicy}
                          onChange={(event) => onAuto(source.group.key, event.target.checked)}
                        />
                        {t(
                          globalAuto
                            ? 'Automatic updates are on in Settings.'
                            : 'Update this automatically when a newer version arrives.',
                        )}
                      </label>
                    </details>
                  )
                )}
              </section>
            );
          })}
        </div>
      )}
    </li>
  );
}
