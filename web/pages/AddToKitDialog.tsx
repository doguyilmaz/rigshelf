import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { AssetSummary } from '../../src/services/asset-model';
import type { KitSummary } from '../../src/services/Kits';
import { call } from '../app/client';
import { Button, Modal, Spinner } from '../components';
import { t } from '../i18n';

export function AddToKitDialog({
  asset,
  onClose,
  notify,
}: {
  asset: AssetSummary;
  onClose: () => void;
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const queryClient = useQueryClient();
  const kits = useQuery({ queryKey: ['kits'], queryFn: () => call('GET /api/v2/kits') });
  const [added, setAdded] = useState<string[]>([]);
  const pin = useMutation({
    mutationFn: (kitId: string) =>
      call('POST /api/v2/kit/pin', { id: kitId, add: asset.entryId ? [asset.entryId] : [] }),
    onSuccess: async (_result, kitId) => {
      setAdded((current) => [...current, kitId]);
      await queryClient.invalidateQueries({ queryKey: ['kits'] });
      await queryClient.invalidateQueries({ queryKey: ['kit-items', kitId] });
    },
    onError: (error) => notify(error.message, true),
  });
  const suggested = (kits.data ?? []).filter((kit) => asset.shelves.includes(kit.shelf));
  const others = (kits.data ?? []).filter((kit) => !asset.shelves.includes(kit.shelf));
  const row = (kit: KitSummary) => (
    <li key={kit.id}>
      <span>
        <strong>{kit.name}</strong>
        <small>
          {kit.parentName ? t('Builds on {{name}}', { name: kit.parentName }) : t('Starting point')}
        </small>
      </span>
      {added.includes(kit.id) ? (
        <span className="rs-done">
          <Check size={15} /> {t('Added')}
        </span>
      ) : (
        <Button variant="secondary" disabled={pin.isPending} onClick={() => pin.mutate(kit.id)}>
          {t('Add')}
        </Button>
      )}
    </li>
  );
  return (
    <Modal title={t('Add {{name}} to a kit', { name: asset.name })} onClose={onClose}>
      {kits.isPending ? (
        <Spinner />
      ) : (
        <ul className="rs-pick-list">
          {suggested.map(row)}
          {others.map(row)}
        </ul>
      )}
    </Modal>
  );
}
