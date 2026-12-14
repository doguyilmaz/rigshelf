import { BookOpenText, FileText, Package, Plug } from 'lucide-react';
import { useState } from 'react';
import { type DocumentChoice, documentChoices } from '../../src/core/document-index';
import type { DocumentLocation, Entry, Installation, Project } from '../../src/core/model';
import type { AssetKind } from '../../src/services/asset-model';
import { shortPath } from '../api';
import { clientLabel } from '../client-label';
import { Button, Notice, SearchBox } from '../components';
import { FileScrollArea } from '../FileWorkspace';
import { PAGE_SIZE } from '../format';
import { t } from '../i18n';
import { Select } from '../Select';
import { kindNames } from './AssetRow';

export type { DocumentChoice } from '../../src/core/document-index';
export type ProjectEntryChoice = Omit<Entry, 'body'> & {
  installPaths: string[];
  providers: string[];
};

export function ProjectDocuments({
  project,
  onOpen,
  entries = [],
  installations = [],
  selectedEntryId,
  onOpenEntry,
  sharedFiles = [],
  sharedWarnings = [],
  selectedKey,
}: {
  project: Project;
  onOpen: (file: DocumentChoice) => void;
  entries?: Omit<Entry, 'body'>[];
  installations?: Installation[];
  selectedEntryId?: string;
  onOpenEntry?: (entry: ProjectEntryChoice) => void;
  sharedFiles?: DocumentLocation[];
  sharedWarnings?: string[];
  selectedKey?: string;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});
  const files = documentChoices(project, sharedFiles);
  const projectEntries: ProjectEntryChoice[] = entries
    .map((entry) => {
      const installs = installations.filter(
        (item) => item.projectId === project.id && item.entryId === entry.id,
      );
      return {
        ...entry,
        installPaths: installs.map((item) => item.path.split('#')[0]!),
        providers: [...new Set(installs.map((item) => item.provider))],
      };
    })
    .filter((entry) => entry.installPaths.length > 0);
  const warnings = [...new Set([...(project.inventoryWarnings || []), ...sharedWarnings])];
  const needle = query.toLocaleLowerCase();
  const filteredEntries = projectEntries.filter(
    (entry) =>
      (kind === 'all' || entry.kind === kind) &&
      `${entry.name} ${entry.description} ${entry.installPaths.join(' ')} ${entry.providers.map(clientLabel).join(' ')} ${entry.kind}`
        .toLocaleLowerCase()
        .includes(needle),
  );
  const filtered = files.filter(
    (file) =>
      (kind === 'all' || file.kind === kind) &&
      `${file.path} ${file.sourcePath} ${file.provider} ${clientLabel(file.provider)} ${file.kind}`
        .toLocaleLowerCase()
        .includes(needle),
  );
  const totalCount = files.length + projectEntries.length;
  const groups = [
    { scope: 'project', title: 'Project files' },
    { scope: 'user-project', title: 'Project memory outside the repository' },
    { scope: 'global', title: 'Global AI files' },
  ] as const;
  return (
    <>
      <div className="file-sidebar-heading">
        <h3>{t('AI FILES')}</h3>
        <span>{totalCount}</span>
      </div>
      {totalCount > 0 && (
        <div className="ai-file-filters">
          <Select
            value={kind}
            onValueChange={(value) => {
              setKind(value);
              setVisibleCounts({});
            }}
            label={t('AI file type')}
            options={[
              { value: 'all', label: t('All AI files'), count: totalCount },
              ...(projectEntries.some((entry) => entry.kind === 'skill')
                ? [
                    {
                      value: 'skill',
                      label: t('Skills'),
                      count: projectEntries.filter((entry) => entry.kind === 'skill').length,
                    },
                  ]
                : []),
              ...(projectEntries.some((entry) => entry.kind === 'mcp')
                ? [
                    {
                      value: 'mcp',
                      label: t('MCP servers'),
                      count: projectEntries.filter((entry) => entry.kind === 'mcp').length,
                    },
                  ]
                : []),
              ...(
                [
                  ['instruction', 'Instructions'],
                  ['memory', 'Memory'],
                  ['rule', 'Rules'],
                  ['agent', 'Agents'],
                  ['command', 'Commands'],
                  ['config', 'Config'],
                  ['plugin', 'Plugins'],
                  ['hook', 'Hooks'],
                ] as const
              ).map(([value, label]) => ({
                value,
                label: t(label),
                count:
                  files.filter((file) => file.kind === value).length +
                  (value === 'plugin'
                    ? projectEntries.filter((entry) => entry.kind === 'plugin').length
                    : 0),
              })),
            ]}
          />
          <SearchBox
            label={t('Search AI files')}
            value={query}
            onChange={(value) => {
              setQuery(value);
              setVisibleCounts({});
            }}
            placeholder={t('Search AI files by name, path or provider…')}
          />
        </div>
      )}
      <FileScrollArea className="project-file-list" label={t('AI file list')}>
        {onOpenEntry && filteredEntries.length > 0 && (
          <details className="project-document-group" open>
            <summary>
              {t('Skills & MCP')} <span>{filteredEntries.length}</span>
            </summary>
            <div className="document-buttons">
              {filteredEntries.map((entry) => {
                const EntryIcon =
                  entry.kind === 'skill' ? BookOpenText : entry.kind === 'mcp' ? Plug : Package;
                return (
                  <button
                    type="button"
                    key={entry.id}
                    aria-label={entry.name}
                    aria-pressed={selectedEntryId === entry.id}
                    onClick={() => onOpenEntry(entry)}
                  >
                    <EntryIcon size={15} aria-hidden="true" />
                    <span>
                      <strong>{entry.name}</strong>
                      <small>
                        {entry.providers.map(clientLabel).join(', ')} ·{' '}
                        {t(kindNames[entry.kind as AssetKind] ?? entry.kind)}
                      </small>
                    </span>
                  </button>
                );
              })}
            </div>
          </details>
        )}
        {groups.map((group) => {
          const matches = filtered.filter((file) => file.scope === group.scope);
          const visible = matches.slice(0, visibleCounts[group.scope] || PAGE_SIZE);
          if (!matches.length) return null;
          return (
            <details
              key={group.scope}
              className="project-document-group"
              open={group.scope !== 'global' || Boolean(query)}
            >
              <summary>
                {t(group.title)} <span>{matches.length}</span>
              </summary>
              <div className="document-buttons">
                {visible.map((file) => (
                  <button
                    type="button"
                    key={file.id || file.path}
                    aria-label={file.path}
                    aria-pressed={selectedKey === (file.id || file.sourcePath)}
                    onClick={() => onOpen(file)}
                  >
                    <FileText size={15} aria-hidden="true" />
                    <span>
                      <strong>{file.path}</strong>
                      <small>
                        {file.scope === 'project'
                          ? `${clientLabel(file.provider)} · ${t(kindNames[file.kind as AssetKind] ?? file.kind)}`
                          : shortPath(file.sourcePath)}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
              {matches.length > visible.length && (
                <div className="ai-files-more">
                  <small>
                    {t('Showing {{shown}} of {{total}} files', {
                      shown: visible.length,
                      total: matches.length,
                    })}
                  </small>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setVisibleCounts((current) => ({
                        ...current,
                        [group.scope]: visible.length + PAGE_SIZE,
                      }))
                    }
                  >
                    {t('Show more files')}
                  </Button>
                </div>
              )}
            </details>
          );
        })}
        {totalCount === 0 && (
          <Notice>
            {t(
              'No AI files found in the inspected locations. Scan again after adding files or changing roots.',
            )}
          </Notice>
        )}
        {totalCount > 0 && !filtered.length && !filteredEntries.length && (
          <p className="field-help">{t('No files match this search.')}</p>
        )}
        {Boolean(warnings.length) && (
          <details className="project-inventory-notes">
            <summary>{t('Some AI locations could not be fully inspected')}</summary>
            {warnings.map((warning) => (
              <p key={warning}>{shortPath(warning)}</p>
            ))}
          </details>
        )}
      </FileScrollArea>
    </>
  );
}
