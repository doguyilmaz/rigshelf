import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import type { ApplyUpdates } from '../../src/api/schemas';
import type { ProjectSummary } from '../../src/core/workbench-state';
import { formatDay, shortPath } from '../api';
import { Button, Modal, Spinner } from '../components';
import { t } from '../i18n';
import { Select } from '../Select';
import { ChangeSummary, InstructionDiff, useUpdateDiff } from './UpdateChanges';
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
  const diff = useUpdateDiff(selected, source);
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
            <ArrowRight size={13} aria-hidden />{' '}
            {t('Newest from {{source}}', { source: source.source?.name ?? '' })}
            {source.latestRevision && (
              <code title={source.latestRevision}>{shortRevision(source.latestRevision)}</code>
            )}
            {source.latestUpdatedAt && (
              <small>
                {t('available since {{date}}', { date: formatDay(source.latestUpdatedAt) })}
              </small>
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
            <ChangeSummary files={data.files} />
            <InstructionDiff diff={data} />
            {data.state === 'unknown' && (
              <p>
                {t(
                  'Only the name matches this source. Replacing this copy uses the version shown above.',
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
                {t(data.state === 'update' ? 'Update this copy' : 'Replace this copy')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
