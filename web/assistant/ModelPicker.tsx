import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { AiPreferences, ProviderStatus } from '../../src/services/ai/AiProviders';
import { call } from '../app/client';
import { ClientMark } from '../ClientMark';
import { t } from '../i18n';
import { Select } from '../Select';

export interface ProvidersResponse {
  providers: ProviderStatus[];
  preferences: AiPreferences;
  keys: Record<string, 'keychain' | 'environment' | 'missing'>;
}

export function useProviders() {
  return useQuery({
    queryKey: ['ai-providers'],
    queryFn: () => call('GET /api/v2/ai/providers'),
    staleTime: 60_000,
  });
}

export function useModels(provider: string) {
  return useQuery({
    queryKey: ['ai-models', provider],
    queryFn: () => call('GET /api/v2/ai/models', { provider }),
    enabled: Boolean(provider),
    staleTime: 10 * 60_000,
    retry: false,
  });
}

export function ModelPicker({
  provider,
  model,
  onChange,
  compact = false,
  automatic,
}: {
  provider: string;
  model: string;
  onChange: (value: { provider: string; model: string }) => void;
  compact?: boolean;
  /** Provider used while none is chosen. */
  automatic?: string;
}): ReactNode {
  const providers = useProviders();
  const models = useModels(provider);
  const list = providers.data?.providers ?? [];
  const current = list.find((item) => item.id === provider);
  const modelOptions = [
    ...new Set([...(models.data ?? current?.suggested ?? []), ...(model ? [model] : [])]),
  ];
  return (
    <div className={`rs-model-picker ${compact ? 'compact' : ''}`}>
      <Select
        label={t('Provider')}
        value={provider || 'none'}
        onValueChange={(value) => {
          const next = list.find((item) => item.id === value);
          onChange({ provider: value, model: next?.suggested[0] ?? '' });
        }}
        options={[
          ...(provider
            ? []
            : [
                {
                  value: 'none',
                  label: automatic
                    ? t('Automatic · {{provider}}', { provider: automatic })
                    : t('Choose a provider'),
                },
              ]),
          ...list.map((item) => ({
            value: item.id,
            icon: <ClientMark id={item.id} provider size={16} />,
            label: item.available ? item.label : `${item.label} (${t('not set up')})`,
          })),
        ]}
      />
      <Select
        label={t('Model')}
        value={model || 'default'}
        searchable={modelOptions.length > 8}
        onValueChange={(value) => onChange({ provider, model: value === 'default' ? '' : value })}
        options={[
          {
            value: 'default',
            label: models.isFetching ? t('Loading models…') : t('Default model'),
          },
          ...modelOptions.map((value) => ({ value, label: value })),
        ]}
      />
    </div>
  );
}
