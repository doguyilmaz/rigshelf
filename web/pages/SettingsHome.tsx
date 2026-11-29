import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, KeyRound } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { tasks } from '../../src/services/ai/catalog';
import type { EmbeddingStatus } from '../../src/services/ai/Embeddings';
import type { UpdatePolicy } from '../../src/services/Updates';
import { v2 } from '../app/client';
import { accents, setAppearance, type ThemeMode, useAppearance } from '../app/theme';
import { ModelPicker, useProviders } from '../assistant/ModelPicker';
import { Button, Spinner } from '../components';
import { languages, setLocale, t, useLocale, useLocaleState } from '../i18n';
import type { PageProps } from '../main';
import { Select } from '../Select';

const LegacySettings = lazy(() =>
  import('./Settings').then((module) => ({ default: module.Settings })),
);
const Backups = lazy(() => import('./Backups').then((module) => ({ default: module.Backups })));
const Machines = lazy(() => import('./Machines').then((module) => ({ default: module.Machines })));

const sections = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'ai', label: 'AI providers' },
  { id: 'updates', label: 'Updates' },
  { id: 'discovery', label: 'Discovery and data' },
  { id: 'backups', label: 'Backups' },
  { id: 'machines', label: 'Other machines' },
] as const;
type Section = (typeof sections)[number]['id'];

const keyLabels: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Google AI Studio (Gemini)',
  openrouter: 'OpenRouter',
  github: 'GitHub token (faster update checks)',
};

function Appearance(): ReactNode {
  const appearance = useAppearance();
  const locale = useLocale();
  const localeState = useLocaleState();
  return (
    <div className="rs-settings-group">
      <div className="rs-field">
        <span>{t('Theme')}</span>
        <div className="rs-segmented" role="radiogroup" aria-label={t('Theme')}>
          {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => (
            <button
              type="button"
              role="radio"
              key={mode}
              aria-checked={appearance.mode === mode}
              onClick={() => setAppearance({ mode })}
            >
              {t(mode === 'system' ? 'Match system' : mode === 'light' ? 'Light' : 'Dark')}
            </button>
          ))}
        </div>
      </div>
      <div className="rs-field">
        <span>{t('Accent')}</span>
        <div className="rs-swatches" role="radiogroup" aria-label={t('Accent')}>
          {accents.map((accent) => (
            <button
              type="button"
              role="radio"
              key={accent}
              data-accent-swatch={accent}
              aria-checked={appearance.accent === accent}
              aria-label={t(accent)}
              title={t(accent)}
              onClick={() => setAppearance({ accent })}
            >
              {appearance.accent === accent && <Check size={13} />}
            </button>
          ))}
        </div>
      </div>
      <div className="rs-field">
        <span>{t('Density')}</span>
        <div className="rs-segmented" role="radiogroup" aria-label={t('Density')}>
          {(['comfortable', 'compact'] as const).map((density) => (
            <button
              type="button"
              role="radio"
              key={density}
              aria-checked={appearance.density === density}
              onClick={() => setAppearance({ density })}
            >
              {t(density === 'comfortable' ? 'Comfortable' : 'Compact')}
            </button>
          ))}
        </div>
      </div>
      <div className="rs-field">
        <span>{t('Language')}</span>
        <Select
          label={t('Language')}
          value={locale}
          onValueChange={(value) => void setLocale(value)}
          options={languages.map((language) => ({ value: language.value, label: language.label }))}
        />
      </div>
      {localeState.error && (
        <p className="rs-chat-error" role="alert">
          {t(localeState.error)}
        </p>
      )}
    </div>
  );
}

function KeyRow({ name, status }: { name: string; status: string }): ReactNode {
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const save = useMutation({
    mutationFn: (next: string | undefined) =>
      v2('ai/keys', {}, { method: 'POST', body: { name, value: next } }),
    onSuccess: async () => {
      setValue('');
      await queryClient.invalidateQueries({ queryKey: ['ai-providers'] });
      await queryClient.invalidateQueries({ queryKey: ['ai-models'] });
    },
  });
  return (
    <div className="rs-key">
      <KeyRound size={15} aria-hidden />
      <div>
        <strong>{t(keyLabels[name] ?? name)}</strong>
        <small data-status={status}>
          {status === 'keychain'
            ? t('Stored in the system keychain')
            : status === 'environment'
              ? t('Read from an environment variable')
              : t('Not set')}
        </small>
      </div>
      <input
        type="password"
        autoComplete="off"
        placeholder={status === 'missing' ? t('Paste a key') : t('Replace key')}
        value={value}
        aria-label={t('{{name}} key', { name: t(keyLabels[name] ?? name) })}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button
        variant="secondary"
        disabled={!value.trim() || save.isPending}
        onClick={() => save.mutate(value)}
      >
        {t('Save')}
      </Button>
      {status === 'keychain' && (
        <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(undefined)}>
          {t('Remove')}
        </Button>
      )}
      {save.isError && <p role="alert">{save.error.message}</p>}
    </div>
  );
}

const embeddingDefaults: Record<string, string> = {
  ollama: 'embeddinggemma',
  openai: 'text-embedding-3-small',
  gemini: 'gemini-embedding-001',
  openrouter: 'openai/text-embedding-3-small',
};

function SemanticSearch(): ReactNode {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ['embeddings'],
    queryFn: () => v2<EmbeddingStatus>('ai/embeddings'),
  });
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const currentProvider = provider || status.data?.choice?.provider || 'ollama';
  const currentModel = model || status.data?.choice?.model || embeddingDefaults[currentProvider];
  const choose = useMutation({
    mutationFn: () =>
      v2<EmbeddingStatus>(
        'ai/embeddings/choose',
        {},
        {
          method: 'POST',
          body: { provider: currentProvider, model: currentModel },
        },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['embeddings'] }),
  });
  const build = useMutation({
    mutationFn: () =>
      v2<{ embedded: number }>('ai/embeddings/build', {}, { method: 'POST', body: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['embeddings'] }),
  });
  return (
    <div className="rs-settings-group">
      <h3>{t('Semantic search')}</h3>
      <p className="rs-muted">
        {t(
          'Optional. With an embedding model the Assistant finds related items by meaning, not only by matching words. Ollama keeps it on this machine.',
        )}
      </p>
      <div className="rs-field">
        <span>{t('Embedding model')}</span>
        <div className="rs-model-picker">
          <Select
            label={t('Provider')}
            value={currentProvider}
            onValueChange={(value) => {
              setProvider(value);
              setModel(embeddingDefaults[value] ?? '');
            }}
            options={[
              { value: 'ollama', label: 'Ollama' },
              { value: 'openai', label: 'OpenAI API' },
              { value: 'gemini', label: 'Gemini API' },
              { value: 'openrouter', label: 'OpenRouter' },
            ]}
          />
          <input
            className="rs-inline-input"
            value={currentModel}
            aria-label={t('Embedding model')}
            onChange={(event) => setModel(event.target.value)}
          />
          <Button variant="secondary" disabled={choose.isPending} onClick={() => choose.mutate()}>
            {t('Use this model')}
          </Button>
        </div>
      </div>
      <div className="rs-field">
        <span>
          {t('Index')}
          <small>
            {status.data
              ? t('{{indexed}} of {{total}} items embedded', {
                  indexed: status.data.indexed,
                  total: status.data.total,
                })
              : ''}
          </small>
        </span>
        <span>
          <Button
            variant="secondary"
            disabled={!status.data?.choice || build.isPending}
            onClick={() => build.mutate()}
          >
            {build.isPending ? t('Embedding…') : t('Build or refresh index')}
          </Button>
        </span>
      </div>
      {(choose.isError || build.isError) && (
        <p className="rs-chat-error" role="alert">
          {(choose.error ?? build.error)?.message}
        </p>
      )}
    </div>
  );
}

function AiSettings(): ReactNode {
  const providers = useProviders();
  const queryClient = useQueryClient();
  const preferences = useMutation({
    mutationFn: (value: Record<string, { provider: string; model: string }>) =>
      v2('ai/preferences', {}, { method: 'POST', body: { tasks: value } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ai-providers'] }),
  });
  if (providers.isPending) return <Spinner />;
  if (providers.isError) return <p role="alert">{providers.error.message}</p>;
  const { data } = providers;
  return (
    <>
      <div className="rs-settings-group">
        <h3>{t('Which model does what')}</h3>
        <p className="rs-muted">
          {t('Pick a small fast model for quick fixes and a stronger one for writing new assets.')}
        </p>
        {tasks.map((task) => {
          const saved = data.preferences.tasks[task.id];
          return (
            <div className="rs-field rs-task" key={task.id}>
              <span>
                {t(task.label)}
                <small>{t(task.hint)}</small>
              </span>
              <ModelPicker
                provider={saved?.provider ?? ''}
                model={saved?.model ?? ''}
                onChange={(value) => preferences.mutate({ [task.id]: value })}
              />
            </div>
          );
        })}
      </div>
      <div className="rs-settings-group">
        <h3>{t('Providers on this machine')}</h3>
        <ul className="rs-provider-list">
          {data.providers.map((provider) => (
            <li key={provider.id} data-available={provider.available}>
              <span className="rs-dot" aria-hidden />
              <strong>{provider.label}</strong>
              <small>
                {provider.available ? t(provider.note) : t(provider.reason ?? 'Not set up')}
              </small>
            </li>
          ))}
        </ul>
      </div>
      <SemanticSearch />
      <div className="rs-settings-group">
        <h3>{t('API keys')}</h3>
        <p className="rs-muted">
          {t(
            'Keys go to the system keychain, never into the library, exports or logs. CLI providers use their own logins.',
          )}
        </p>
        {Object.entries(data.keys).map(([name, status]) => (
          <KeyRow key={name} name={name} status={status} />
        ))}
      </div>
    </>
  );
}

function UpdateSettings(): ReactNode {
  const queryClient = useQueryClient();
  const policy = useQuery({
    queryKey: ['update-policy'],
    queryFn: () => v2<UpdatePolicy>('updates/policy'),
  });
  const save = useMutation({
    mutationFn: (patch: Partial<UpdatePolicy>) =>
      v2<UpdatePolicy>('updates/policy', {}, { method: 'POST', body: patch }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['update-policy'] });
      await queryClient.invalidateQueries({ queryKey: ['updates'] });
    },
  });
  if (!policy.data) return <Spinner />;
  return (
    <div className="rs-settings-group">
      <div className="rs-field">
        <span>
          {t('When a newer revision is found')}
          <small>{t('Locally edited copies always wait for you, with a diff.')}</small>
        </span>
        <div className="rs-segmented" role="radiogroup">
          {(['ask', 'auto'] as const).map((mode) => (
            <button
              type="button"
              role="radio"
              key={mode}
              aria-checked={policy.data.mode === mode}
              onClick={() => save.mutate({ mode })}
            >
              {t(mode === 'ask' ? 'Show it in Inbox' : 'Update silently')}
            </button>
          ))}
        </div>
      </div>
      <div className="rs-field">
        <span>
          {t('Check upstream sources')}
          <small>{t('Runs while Rigshelf is open.')}</small>
        </span>
        <Select
          label={t('Check upstream sources')}
          value={String(policy.data.checkEveryHours)}
          onValueChange={(value) => save.mutate({ checkEveryHours: Number(value) })}
          options={[
            { value: '0', label: t('Only when I ask') },
            { value: '6', label: t('Every 6 hours') },
            { value: '24', label: t('Once a day') },
            { value: '168', label: t('Once a week') },
          ]}
        />
      </div>
      <div className="rs-field">
        <span>
          {t('Always update silently')}
          <small>{t('These update even when the rule above is “Show it in Inbox”.')}</small>
        </span>
        <span className="rs-muted">
          {policy.data.autoKeys.length
            ? policy.data.autoKeys.map((key) => key.split(':').slice(1).join(':')).join(', ')
            : t('None yet. Choose “Always update” on an item in Inbox.')}
        </span>
      </div>
    </div>
  );
}

export function SettingsHome(props: PageProps): ReactNode {
  const [section, setSection] = useState<Section>('appearance');
  return (
    <div className="rs-page rs-settings">
      <header className="rs-page-head">
        <div>
          <h1>{t('Settings')}</h1>
          <p>{t('How Rigshelf looks, which AI it uses and how it keeps your assets current.')}</p>
        </div>
      </header>
      <div className="rs-settings-layout">
        <nav className="rs-shelves" aria-label={t('Settings sections')}>
          {sections.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={section === item.id}
              onClick={() => setSection(item.id)}
            >
              <span>{t(item.label)}</span>
            </button>
          ))}
        </nav>
        <section className="rs-settings-body">
          {section === 'appearance' && <Appearance />}
          {section === 'ai' && <AiSettings />}
          {section === 'updates' && <UpdateSettings />}
          <Suspense fallback={<Spinner />}>
            {section === 'discovery' && <LegacySettings {...props} />}
            {section === 'backups' && <Backups {...props} />}
            {section === 'machines' && <Machines {...props} />}
          </Suspense>
        </section>
      </div>
    </div>
  );
}
