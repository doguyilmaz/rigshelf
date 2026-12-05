import { useQuery } from '@tanstack/react-query';
import type { InstallStatus, UpdateDiff } from '../../src/api/schemas';
import { call } from '../app/client';
import { Button, Spinner } from '../components';
import { DiffHunks } from '../DiffHunks';
import { t } from '../i18n';
import type { SourceGroup } from './update-versions';

const VISIBLE_FILES = 6;

export function useUpdateDiff(install: InstallStatus, source: SourceGroup) {
  return useQuery({
    queryKey: ['update-diff', install.path, install.entryId, source.latestId, source.key],
    queryFn: ({ signal }) => call('GET /api/v2/updates/diff', { path: install.path }, { signal }),
  });
}

const fileStates = {
  changed: 'changed',
  added: 'new file',
  removed: 'removed',
} as const;

function FileItem({ file }: { file: UpdateDiff['files'][number] }) {
  if (file.status === 'same') return null;
  return (
    <li data-status={file.status}>
      <code>{file.file}</code> <small>{t(fileStates[file.status])}</small>
    </li>
  );
}

/** How many files an update touches, then which ones. */
export function ChangeSummary({ files }: { files: UpdateDiff['files'] }) {
  const touched = files.filter((file) => file.status !== 'same');
  if (!touched.length) return <p className="rs-muted">{t('The files are identical.')}</p>;
  const count = (status: UpdateDiff['files'][number]['status']) =>
    touched.filter((file) => file.status === status).length;
  const parts = [
    count('changed') && t('{{count}} changed', { count: count('changed') }),
    count('added') && t('{{count}} new', { count: count('added') }),
    count('removed') && t('{{count}} removed', { count: count('removed') }),
  ].filter(Boolean);
  return (
    <div className="rs-change-summary">
      <p>
        <strong>
          {t(touched.length === 1 ? '1 file is affected' : '{{count}} files are affected', {
            count: touched.length,
          })}
        </strong>{' '}
        <span className="rs-muted">{parts.join(' · ')}</span>
      </p>
      <ul className="rs-diff-files">
        {touched.slice(0, VISIBLE_FILES).map((file) => (
          <FileItem key={file.file} file={file} />
        ))}
      </ul>
      {touched.length > VISIBLE_FILES && (
        <details className="rs-diff-more">
          <summary>{t('{{count}} more files', { count: touched.length - VISIBLE_FILES })}</summary>
          <ul className="rs-diff-files">
            {touched.slice(VISIBLE_FILES).map((file) => (
              <FileItem key={file.file} file={file} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The instruction text diff, labelled so the minus and plus sides are unambiguous. */
export function InstructionDiff({ diff }: { diff: UpdateDiff }) {
  if (!diff.hunks.length)
    return (
      <p className="rs-muted">
        {t(
          diff.files.some((file) => file.status !== 'same')
            ? 'SKILL.md is the same; only supporting files differ.'
            : 'The files are identical.',
        )}
      </p>
    );
  return (
    <>
      <p className="rs-diff-legend">
        <code>SKILL.md</code>
        <span data-op="Delete">− {t('installed now')}</span>
        <span data-op="Insert">+ {t('after the update')}</span>
      </p>
      <DiffHunks hunks={diff.hunks} />
    </>
  );
}

/** Loaded when an update is opened: what the newer version changes in one installed copy. */
export function UpdatePreview({
  install,
  source,
}: {
  install: InstallStatus;
  source: SourceGroup;
}) {
  const diff = useUpdateDiff(install, source);
  if (diff.isPending) return <Spinner text={t('Comparing versions…')} />;
  if (diff.isError)
    return (
      <p role="alert">
        {diff.error.message}{' '}
        <Button variant="ghost" onClick={() => void diff.refetch()}>
          {t('Try again')}
        </Button>
      </p>
    );
  return (
    <div className="rs-update-preview">
      <ChangeSummary files={diff.data.files} />
      <InstructionDiff diff={diff.data} />
    </div>
  );
}
