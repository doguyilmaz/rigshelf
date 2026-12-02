import { Save } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { defaultDraftModel } from '../../src/core/ai-models';
import type { Settings as SettingsValue } from '../../src/core/model';
import { AiConnectionEditor } from '../AiConnectionEditor';
import { AiModelPicker } from '../AiModelPicker';
import type { ShellProps } from '../app/CatalogPage';
import { call } from '../app/client';
import { ClientMark } from '../ClientMark';
import { clientLabel } from '../client-label';
import { Button } from '../components';
import { useDraftGuard } from '../drafts';
import { t } from '../i18n';
import { OllamaModelPicker } from '../OllamaModelPicker';
import { Select } from '../Select';

type DraftFields = Pick<SettingsValue, 'aiRunner' | 'aiModel' | 'ollamaModel' | 'aiConnections'>;

const pick = (settings: SettingsValue): DraftFields => ({
  aiRunner: settings.aiRunner,
  aiModel: settings.aiModel,
  ollamaModel: settings.ollamaModel,
  aiConnections: settings.aiConnections,
});

/** Which runner drafts Skills and MCP definitions in the Library authoring panels. */
export function DraftAiSettings({ state, refresh, notify }: ShellProps): ReactNode {
  const [value, setValue] = useState(() => pick(state.settings));
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(value) !== JSON.stringify(pick(state.settings));
  useDraftGuard(dirty, t('AI, when you ask'));
  const update = <Key extends keyof DraftFields>(key: Key, next: DraftFields[Key]) =>
    setValue((current) => ({ ...current, [key]: next }));
  async function save(): Promise<void> {
    setBusy(true);
    try {
      const saved = await call('PUT /api/v2/settings', { ...state.settings, ...value });
      setValue(pick(saved));
      await refresh();
      notify(t('Workbench preferences saved'));
    } catch (error) {
      notify((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rs-settings-group">
      <h3>{t('AI, when you ask')}</h3>
      <p className="rs-muted">
        {t(
          'Create and format drafts with Claude Code, Codex or Ollama. Your connected Agent can also answer draft requests through MCP. Generation runs only when you ask; review before saving.',
        )}
      </p>
      <div className="form-two-columns">
        <label htmlFor="review-provider">
          {t('Review provider')}
          <Select
            label={t('Review provider')}
            id="review-provider"
            value={value.aiRunner}
            onValueChange={(runner) => {
              setValue((current) => ({
                ...current,
                aiRunner: runner as SettingsValue['aiRunner'],
                aiModel: defaultDraftModel(runner),
              }));
            }}
            options={[
              { value: 'none', label: t('Choose in AI panels') },
              { value: 'session', label: t('Current Agent · MCP drafts') },
              { value: 'compatible', label: t('API connection') },
              ...['claude', 'codex', 'kiro', 'opencode', 'antigravity', 'grok', 'ollama'].map(
                (runner) => ({
                  value: runner,
                  icon: <ClientMark id={runner} size={16} />,
                  label:
                    runner === 'ollama'
                      ? t('Ollama · local generation')
                      : ['claude', 'codex'].includes(runner)
                        ? t('{{runner}} · direct drafts', { runner: clientLabel(runner) })
                        : t('{{runner}} · connected Agent via MCP', {
                            runner: clientLabel(runner),
                          }),
                }),
              ),
            ]}
          />
        </label>
        {value.aiRunner === 'ollama' && (
          <div>
            <label className="field-label" htmlFor="settings-ollama-model">
              {t('Ollama model')}
            </label>
            <OllamaModelPicker
              id="settings-ollama-model"
              label={t('Ollama model')}
              value={value.ollamaModel}
              onValueChange={(model) => update('ollamaModel', model)}
            />
          </div>
        )}
        {(value.aiRunner === 'claude' || value.aiRunner === 'codex') && (
          <div>
            <label className="field-label" htmlFor="settings-ai-model">
              {t('Drafting model')}
            </label>
            <AiModelPicker
              label={t('Drafting model')}
              key={value.aiRunner}
              id="settings-ai-model"
              runner={value.aiRunner}
              value={value.aiModel}
              onValueChange={(model) => update('aiModel', model)}
            />
          </div>
        )}
      </div>
      <AiConnectionEditor
        value={value.aiConnections}
        onChange={(connections) => update('aiConnections', connections)}
      />
      <div className="editor-bottom">
        <span className="muted">{t('Everything is stored on this machine.')}</span>
        <Button type="button" disabled={busy || !dirty} onClick={() => void save()}>
          <Save size={15} /> {t('Save drafting preferences')}
        </Button>
      </div>
    </section>
  );
}
