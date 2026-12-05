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
import { shortPath } from '../api';
import { ClientGroup, ClientMark } from '../ClientMark';
import { clientLabel } from '../client-label';
import { Button } from '../components';
import { countText } from '../format';
import { t } from '../i18n';
import {
  type AssetUpdates,
  eligibleFolders,
  type InstalledVersion,
  locationScope,
  type SourceVersions,
  shortRevision,
  type UpdateSelection,
} from './update-versions';

const versionStates = {
  update: { label: 'Update available', icon: ArrowDownToLine },
  edited: { label: 'Local version', icon: GitFork },
  unknown: { label: 'Source unconfirmed', icon: CircleHelp },
  conflict: { label: 'Scan needed', icon: TriangleAlert },
  mixed: { label: 'Review version', icon: GitFork },
  current: { label: 'Up to date', icon: Check },
};

function versionNote(state: InstalledVersion['state'], canCompare: boolean): string {
  switch (state) {
    case 'update':
      return 'Matches an earlier saved revision with no local edits.';
    case 'edited':
      return canCompare
        ? 'Edited locally — automatic updates skip this copy; click Compare to inspect differences before replacing.'
        : 'Edited locally — automatic updates skip this copy.';
    case 'unknown':
      return canCompare
        ? 'Found on disk with the same name, not linked to a verified source — click Compare before replacing.'
        : 'Found on disk without a verified upstream source.';
    case 'conflict':
      return 'Scan again to verify this folder before updating.';
    case 'mixed':
      return 'Copies in this group have different states — expand folders to review each copy.';
    case 'current':
      return 'Matches the latest saved revision from this source.';
  }
}

function VersionRow({
  version,
  projects,
  singleScope,
  onCompare,
  latestRevision,
}: {
  version: InstalledVersion;
  projects: ProjectSummary[];
  singleScope: boolean;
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
  const { icon: Icon, label } = versionStates[version.state];
  const explain = versionNote(version.state, Boolean(onCompare));
  const ref = version.revision ?? version.digest;
  return (
    <li className="rs-version-row" data-state={version.state}>
      <div className="rs-version-line">
        <Icon size={16} className="rs-version-symbol" aria-hidden />
        <div className="rs-version-info">
          <div className="rs-version-title">
            <strong>{t(label)}</strong> <code title={ref}>{shortRevision(ref)}</code>
            {version.state === 'update' && latestRevision && (
              <>
                <ArrowRight size={12} aria-label={t('Latest saved version')} />
                <code title={latestRevision}>{shortRevision(latestRevision)}</code>
              </>
            )}
          </div>
          <p className="rs-version-note">{t(explain)}</p>
          {Array.from(scopes, ([key, scoped]) => (
            <div key={key ?? ''} className="rs-version-clients">
              {!singleScope && <b>{locationScope(scoped[0]!, projects)} · </b>}
              <ClientGroup clients={scoped.map((location) => location.provider)} />
            </div>
          ))}
          <button
            type="button"
            className="rs-path-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown size={12} aria-hidden />
            {countText(version.folders.length, 'folder')}
            {locations.length > version.folders.length && (
              <> · {countText(locations.length, 'path')}</>
            )}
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
                {version.state === 'mixed' && <span>{t(versionStates[folder.state].label)}</span>}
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

function sourceLabel(source: SourceVersions) {
  const name = source.group.source?.name;
  if (!name) return t('Unknown source');
  return source.versions.every((version) => version.state === 'unknown')
    ? t('Compare with {{source}}', { source: name })
    : name;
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
}: Actions & { asset: AssetUpdates }) {
  const [open, setOpen] = useState(false);
  const oneSource = asset.sources.length === 1;
  const sourceCount = new Set(asset.sources.flatMap(({ group }) => group.source?.id ?? [])).size;
  const locations = asset.sources.flatMap(({ group }) => group.installs);
  const projectIds = new Set(
    locations.filter((item) => item.scope === 'project').map((item) => item.projectId),
  );
  const global = locations.some((item) => item.scope === 'global');
  const singleScope = Number(global) + projectIds.size === 1;
  const versions = new Set(locations.map((item) => item.digest)).size;
  const scope = [
    global ? t('Global') : '',
    projectIds.size === 1
      ? locationScope(locations.find((item) => item.scope === 'project')!, projects)
      : projectIds.size
        ? countText(projectIds.size, 'project')
        : '',
  ]
    .filter(Boolean)
    .join(' + ');
  const Icon = asset.kind === 'skill' ? BookOpenText : Plug;
  const updateButton = (sources: SourceVersions[]) => {
    const ready = eligibleFolders(sources, projectId);
    return (
      ready.count > 0 && (
        <Button variant="secondary" disabled={busy} onClick={() => onApply(ready.paths)}>
          {t('Update {{folders}}', { folders: countText(ready.count, 'folder') })}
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
          onClick={() => setOpen(!open)}
        >
          <span className="rs-update-icon">
            <Icon size={19} aria-hidden />
          </span>
          <span className="rs-update-identity">
            <strong>{asset.name}</strong>
            <small>
              {oneSource ? sourceLabel(asset.sources[0]!) : countText(sourceCount, 'source')} ·{' '}
              {scope} · {countText(versions, 'version')}
            </small>
          </span>
          <ChevronDown className="rs-disclosure" size={16} aria-hidden />
        </button>
        {oneSource && updateButton(asset.sources)}
      </div>
      {open && (
        <div className="rs-update-body">
          {asset.sources.map((source) => (
            <section className="rs-update-source-section" key={source.group.key}>
              {!oneSource && (
                <div className="rs-update-source-head">
                  <strong>{sourceLabel(source)}</strong>
                  {updateButton([source])}
                </div>
              )}
              <ul className="rs-update-versions">
                {source.versions.map((version) => {
                  const comparable = version.folders.filter(
                    (folder) => folder.state !== 'current' && folder.state !== 'conflict',
                  );
                  return (
                    <VersionRow
                      key={version.digest}
                      version={version}
                      projects={projects}
                      singleScope={singleScope}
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
                          : 'Automatically update copies that match a saved revision.',
                      )}
                    </label>
                  </details>
                )
              )}
            </section>
          ))}
        </div>
      )}
    </li>
  );
}
