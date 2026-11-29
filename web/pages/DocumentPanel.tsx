import { useMutation, useQuery } from '@tanstack/react-query';
import { History, Save } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import type { AssetSummary } from '../../src/services/asset-model';
import type { DocumentContent } from '../../src/services/Documents';
import { invalidateCatalog, v2 } from '../app/client';
import { Button, Modal, Notice, Spinner } from '../components';
import { useDraftGuard } from '../drafts';
import { t } from '../i18n';
import { kindNames } from './AssetRow';

interface BackupSummary {
  id: string;
  createdAt: string;
  digest: string;
}

export function DocumentPanel({
  asset,
  onClose,
  notify,
}: {
  asset: AssetSummary;
  onClose: () => void;
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const document = useQuery({
    queryKey: ['document', asset.id],
    queryFn: ({ signal }) => v2<DocumentContent>('document', { id: asset.id }, { signal }),
  });
  const [draft, setDraft] = useState<string>();
  const [showBackups, setShowBackups] = useState(false);
  useEffect(() => {
    if (document.data) setDraft(document.data.content);
  }, [document.data]);
  const dirty =
    draft !== undefined && document.data !== undefined && draft !== document.data.content;
  useDraftGuard(dirty, asset.name);
  const backups = useQuery({
    queryKey: ['document-backups', asset.id],
    queryFn: () => v2<BackupSummary[]>('document/backups', { id: asset.id }),
    enabled: showBackups,
  });
  const save = useMutation({
    mutationFn: () =>
      v2<DocumentContent>(
        'document',
        {},
        {
          method: 'POST',
          body: { id: asset.id, content: draft ?? '', digest: document.data?.digest ?? '' },
        },
      ),
    onSuccess: async () => {
      notify('Saved. The previous version is kept as a backup.');
      await document.refetch();
      await backups.refetch();
      await invalidateCatalog();
    },
    onError: (error) => notify(error.message, true),
  });
  const restore = useMutation({
    mutationFn: (backupId: string) =>
      v2<DocumentContent>('document/restore', {}, { method: 'POST', body: { backupId } }),
    onSuccess: async () => {
      notify('Restored the earlier version.');
      await document.refetch();
      await backups.refetch();
    },
    onError: (error) => notify(error.message, true),
  });
  return (
    <Modal
      title={asset.name}
      subtitle={`${t(kindNames[asset.kind])}${asset.provider ? `, ${asset.provider}` : ''}: ${asset.path ?? ''}`}
      wide
      onClose={onClose}
    >
      {document.isPending ? (
        <Spinner text={t('Opening the file…')} />
      ) : document.isError ? (
        <div className="rs-empty" role="alert">
          <p>{document.error.message}</p>
          <Button variant="secondary" onClick={() => void document.refetch()}>
            {t('Try again')}
          </Button>
        </div>
      ) : (
        <div className="rs-document">
          {document.data.redacted && (
            <Notice tone="warning">
              {t('Possible secrets are masked. Edit this file in your own editor.')}
            </Notice>
          )}
          <textarea
            className="rs-editor"
            value={draft ?? ''}
            readOnly={!document.data.editable}
            spellCheck={false}
            aria-label={t('File content')}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="rs-document-actions">
            <Button variant="ghost" onClick={() => setShowBackups((value) => !value)}>
              <History size={15} /> {t('Earlier versions')}
            </Button>
            <span className="rs-spacer" />
            {dirty && (
              <Button variant="secondary" onClick={() => setDraft(document.data.content)}>
                {t('Discard')}
              </Button>
            )}
            <Button
              disabled={!dirty || save.isPending || !document.data.editable}
              onClick={() => save.mutate()}
            >
              <Save size={15} /> {save.isPending ? t('Saving…') : t('Save')}
            </Button>
          </div>
          {showBackups && (
            <div className="rs-backups">
              {backups.isPending ? (
                <Spinner />
              ) : !backups.data?.length ? (
                <p>{t('No earlier versions yet. Rigshelf keeps one each time you save here.')}</p>
              ) : (
                <ul>
                  {backups.data.map((backup) => (
                    <li key={backup.id}>
                      <span>{new Date(backup.createdAt).toLocaleString()}</span>
                      <code>{backup.digest.slice(0, 10)}</code>
                      <Button
                        variant="secondary"
                        disabled={restore.isPending}
                        onClick={() => restore.mutate(backup.id)}
                      >
                        {t('Restore')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
