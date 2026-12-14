import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, KeyRound } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { tasks } from '../../src/services/ai/catalog';
import type { UpdatePolicy } from '../../src/services/Updates';
import type { ShellProps } from '../app/CatalogPage';
import { call } from '../app/client';
import { Segmented } from '../app/Segmented';
import { accents, setAppearance, type ThemeMode, useAppearance } from '../app/theme';
import { ModelPicker, useProviders } from '../assistant/ModelPicker';
import { ClientMark } from '../ClientMark';
import { Button, Spinner } from '../components';
import { languages, setLocale, t, useLocale, useLocaleState } from '../i18n';
import { Select } from '../Select';

const LegacySettings = lazy(() =>
  import('./Settings').then((module) => ({ default: module.Settings })),
);
const DraftAiSettings = lazy(() =>
  import('./DraftAiSettings').then((module) => ({ default: module.DraftAiSettings })),
);
const Backups = lazy(() => import('./Backups').then((module) => ({ default: module.Backups })));
const AgentConnections = lazy(() =>
  import('./AgentConnections').then((module) => ({ default: module.AgentConnections })),
);
const Machines = lazy(() => import('./Machines').then((module) => ({ default: module.Machines })));

const sections = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'agents', label: 'Agents' },
  { id: 'ai', label: 'AI providers' },
  { id: 'updates', label: 'Updates' },
  { id: 'discovery', label: 'Discovery and data' },
  { id: 'backups', label: 'Backups' },
  { id: 'machines', label: 'Other machines' },
] as const;
type Section = (typeof sections)[number]['id'];

/** Neutral by default; the others follow theme-factory's Arctic Frost, Ocean Depths, Golden Hour and Desert Rose. */
const accentNames: Record<string, string> = {
  graphite: 'Minimal',
  cobalt: 'Arctic',
  teal: 'Ocean',
  amber: 'Golden hour',
  rose: 'Desert rose',
};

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
        <Segmented<ThemeMode>
          label={t('Theme')}
          value={appearance.mode}
          onChange={(mode) => setAppearance({ mode })}
          options={[
            { value: 'system', label: t('Match system') },
            { value: 'light', label: t('Light') },
            { value: 'dark', label: t('Dark') },
          ]}
        />
      </div>
      <div className="rs-field">
        <span>{t('Accent')}</span>
        <div className="rs-swatch-row">
          <div className="rs-swatches" role="radiogroup" aria-label={t('Accent')}>
            {accents.map((accent) => (
              <label key={accent} data-accent-swatch={accent} title={t(accentNames[accent])}>
                <input
                  type="radio"
                  name="accent"
                  value={accent}
                  checked={appearance.accent === accent}
                  aria-label={t(accentNames[accent])}
                  onChange={() => setAppearance({ accent })}
                />
                {appearance.accent === accent && <Check size={14} aria-hidden />}
              </label>
            ))}
          </div>
          <span className="rs-swatch-active" aria-live="polite">
            {t(accentNames[appearance.accent])}
          </span>
        </div>
      </div>
      <div className="rs-field">
        <span>{t('Density')}</span>
        <Segmented<'comfortable' | 'compact'>
          label={t('Density')}
          value={appearance.density}
          onChange={(density) => setAppearance({ density })}
          options={[
            { value: 'comfortable', label: t('Comfortable') },
            { value: 'compact', label: t('Compact') },
          ]}
        />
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
    mutationFn: (next: string | undefined) => call('POST /api/v2/ai/keys', { name, value: next }),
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
        placeholder={status === 'missing' ? t('Paste a key…') : t('Replace the key…')}
        value={value}
        aria-label={t('{{name}} key', { name: t(keyLabels[name] ?? name) })}
        onChange={(event) => setValue(event.target.value)}
      />
      <div className="rs-key-actions">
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
      </div>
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
    queryFn: () => call('GET /api/v2/ai/embeddings'),
  });
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const currentProvider = provider || status.data?.choice?.provider || 'ollama';
  const currentModel = model || status.data?.choice?.model || embeddingDefaults[currentProvider];
  const choose = useMutation({
    mutationFn: () =>
      call('POST /api/v2/ai/embeddings/choose', { provider: currentProvider, model: currentModel }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['embeddings'] }),
  });
  const build = useMutation({
    mutationFn: () => call('POST /api/v2/ai/embeddings/build'),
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
            autoComplete="off"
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
      call('POST /api/v2/ai/preferences', { tasks: value }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ai-providers'] }),
  });
  if (providers.isPending) return <Spinner />;
  if (providers.isError) return <p role="alert">{providers.error.message}</p>;
  const { data } = providers;
  const providerLabel = (id?: string) => data.providers.find((item) => item.id === id)?.label;
  const firstReady = data.providers.find((item) => item.available)?.label;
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
                automatic={providerLabel(data.preferences.tasks.chat?.provider) ?? firstReady}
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
              <span className="rs-provider-mark">
                <ClientMark id={provider.id} provider size={22} />
                <span className="rs-dot" aria-hidden />
              </span>
              <strong>{provider.label}</strong>
              <small>
                {provider.available
                  ? t(provider.note)
                  : provider.secret
                    ? t('Add its key under API keys below.')
                    : t(provider.reason ?? 'Not set up')}
                {provider.via === 'aims' && ` ${t('Runs through AIMS with its active account.')}`}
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
    queryFn: () => call('GET /api/v2/updates/policy'),
  });
  const save = useMutation({
    mutationFn: (patch: Partial<UpdatePolicy>) => call('POST /api/v2/updates/policy', patch),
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
          {t('When a newer version is found')}
          <small>{t('Locally edited copies always wait for you, with a diff.')}</small>
        </span>
        <Segmented<'ask' | 'auto'>
          label={t('When a newer version is found')}
          value={policy.data.mode}
          onChange={(mode) => save.mutate({ mode })}
          options={[
            { value: 'ask', label: t('Show it in Inbox') },
            { value: 'auto', label: t('Update silently') },
          ]}
        />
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
            ? policy.data.autoKeys.map((key) => key.split(':').at(-1) || key).join(', ')
            : t('None yet. Turn on automatic updates inside an item’s Update settings in Inbox.')}
        </span>
      </div>
    </div>
  );
}

export function SettingsHome(props: ShellProps): ReactNode {
  const [section, setSection] = useState<Section>('appearance');
  return (
    <div className="rs-page rs-settings">
      <header className="rs-page-head">
        <div>
          <h1>{t('Settings')}</h1>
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
            {section === 'agents' && <AgentConnections />}
            {section === 'ai' && <DraftAiSettings {...props} />}
            {section === 'discovery' && <LegacySettings {...props} embedded />}
            {section === 'backups' && <Backups {...props} embedded />}
            {section === 'machines' && <Machines {...props} embedded />}
          </Suspense>
        </section>
      </div>
    </div>
  );
}
