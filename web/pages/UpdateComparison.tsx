import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import type { ApplyUpdates } from '../../src/api/schemas';
import type { ProjectSummary } from '../../src/core/workbench-state';
import { shortPath } from '../api';
import { call } from '../app/client';
import { Button, Modal, Spinner } from '../components';
import { DiffHunks } from '../DiffHunks';
import { t } from '../i18n';
import { Select } from '../Select';
import {
  clientList,
  locationScope,
  shortRevision,
  type UpdateSelection,
  type VersionFolder,
} from './update-versions';

type ApplyRequest = typeof ApplyUpdates.Type;

export function UpdateComparison({
  selection: { source, version },
  projects,
  projectId,
  busy,
  applyError,
  onApply,
  onClose,
}: {
  selection: UpdateSelection;
  projects: ProjectSummary[];
  projectId?: string;
  busy: boolean;
  applyError?: string;
  onApply: (input: ApplyRequest) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(version.folders[0]!.path);
  const folder = version.folders.find((item) => item.path === chosen)!;
  const representative = (item: VersionFolder) =>
    item.locations.find((location) => location.projectId === projectId) ??
    item.locations.find((location) => location.path === item.path) ??
    item.locations[0]!;
  const selected = representative(folder);
  const options = version.folders.map((item) => {
    const scopes = [
      ...new Set(item.locations.map((location) => locationScope(location, projects))),
    ];
    return { value: item.path, label: `${scopes.join(' + ')} · ${clientList(item.locations)}` };
  });
  const labelCounts = new Map<string, number>();
  for (const item of options) labelCounts.set(item.label, (labelCounts.get(item.label) ?? 0) + 1);
  const diff = useQuery({
    queryKey: ['update-diff', selected.path, selected.entryId, source.latestId, source.key],
    queryFn: ({ signal }) => call('GET /api/v2/updates/diff', { path: selected.path }, { signal }),
  });
  const data = diff.data;
  const matchesSelection =
    data?.installedId === selected.entryId &&
    data.latestId === source.latestId &&
    data.sourceKey === source.key &&
    data.folder === folder.path;
  return (
    <Modal
      title={t('Changes for {{name}}', { name: source.name })}
      onClose={onClose}
      closeDisabled={busy}
      wide
    >
      <div className="rs-diff">
        <div className="rs-compare-context">
          {version.folders.length > 1 ? (
            <Select
              label={t('Installation folder')}
              value={chosen}
              onValueChange={setChosen}
              disabled={busy}
              options={options.map((item) => ({
                ...item,
                label:
                  labelCounts.get(item.label)! > 1
                    ? `${item.label} · ${shortPath(item.value)}`
                    : item.label,
              }))}
            />
          ) : (
            <strong>{options[0]?.label}</strong>
          )}
          <code>{shortPath(folder.path)}</code>
          <span>
            {t('Installed version')}{' '}
            <code>{shortRevision(version.revision ?? version.digest)}</code>
            <ArrowRight size={13} aria-hidden /> {source.source?.name}
            {source.latestRevision && (
              <code title={source.latestRevision}>{shortRevision(source.latestRevision)}</code>
            )}
          </span>
        </div>
        {applyError && (
          <p className="rs-chat-error" role="alert">
            {applyError}
          </p>
        )}
        {diff.isPending ? (
          <Spinner />
        ) : diff.isError ? (
          <div role="alert">
            {diff.error.message}{' '}
            <Button variant="ghost" onClick={() => void diff.refetch()}>
              {t('Try again')}
            </Button>
          </div>
        ) : !data || !matchesSelection ? (
          <p role="alert">{t('This selection changed. Reopen the comparison.')}</p>
        ) : (
          <>
            <ul className="rs-diff-files">
              {data.files
                .filter((file) => file.status !== 'same')
                .map((file) => (
                  <li key={file.file}>
                    <code>{file.file}</code>{' '}
                    <small>
                      {t(
                        file.status === 'added'
                          ? 'new file'
                          : file.status === 'removed'
                            ? 'Removed'
                            : 'changed',
                      )}
                    </small>
                  </li>
                ))}
            </ul>
            {data.hunks.length ? (
              <DiffHunks hunks={data.hunks} />
            ) : (
              <p className="rs-muted">
                {t(
                  data.files.some((file) => file.status !== 'same')
                    ? 'SKILL.md is the same; only supporting files differ.'
                    : 'The files are identical.',
                )}
              </p>
            )}
            {data.state === 'unknown' && (
              <p>
                {t(
                  'Only the name matches this source. Replacing this folder uses the version shown above.',
                )}
              </p>
            )}
            <div className="modal-actions">
              <Button variant="secondary" onClick={onClose} disabled={busy}>
                {t('Keep my copy')}
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  onApply({
                    paths: [selected.path],
                    force: data.state !== 'update',
                    reviewed: {
                      installedId: data.installedId,
                      latestId: data.latestId,
                      folder: data.folder,
                      directoryIdentity: data.directoryIdentity,
                      sourceKey: data.sourceKey,
                    },
                  })
                }
              >
                {t(data.state === 'update' ? 'Update this folder' : 'Replace this folder')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
