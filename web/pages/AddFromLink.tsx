import { useMutation } from '@tanstack/react-query';
import { Check, Link2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { AddResult, Candidate, Resolution } from '../../src/services/LinkResolver';
import { invalidateCatalog, v2 } from '../app/client';
import { Button, Modal, Spinner } from '../components';
import { t } from '../i18n';

const typeLabel = { repo: 'Repository', mcp: 'MCP server', reference: 'Reference' };

export function AddFromLink({
  onClose,
  onMoreOptions,
  notify,
}: {
  onClose: () => void;
  onMoreOptions: () => void;
  notify: (text: string, error?: boolean) => void;
}): ReactNode {
  const [input, setInput] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importAll, setImportAll] = useState(true);
  const resolve = useMutation({
    mutationFn: () => v2<Resolution[]>('link/resolve', {}, { method: 'POST', body: { input } }),
    onSuccess: (resolutions) => {
      const initial = new Set<string>();
      for (const resolution of resolutions) {
        const many = resolution.candidates.length > 3;
        const first = resolution.candidates.find((candidate) => !candidate.known);
        if (first && !many) initial.add(first.id);
      }
      setSelected(initial);
    },
  });
  const add = useMutation({
    mutationFn: (candidates: Candidate[]) =>
      v2<AddResult>('link/add', {}, { method: 'POST', body: { candidates, importAll } }),
    onSuccess: async (result) => {
      await invalidateCatalog();
      const skills = result.added.reduce((sum, item) => sum + item.skills, 0);
      notify(
        result.failed.length
          ? t('Added {{added}}; {{failed}} could not be added.', {
              added: result.added.length,
              failed: result.failed.length,
            })
          : t('Added {{count}} items with {{skills}} Skills to your library.', {
              count: result.added.length,
              skills,
            }),
        result.failed.length > 0,
      );
      if (!result.failed.length) onClose();
    },
    onError: (error) => notify(error.message, true),
  });
  const all = resolve.data?.flatMap((resolution) => resolution.candidates) ?? [];
  const chosen = all.filter((candidate) => selected.has(candidate.id));
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <Modal
      title={t('Add from a link')}
      subtitle={t(
        'Paste GitHub or skills.sh links, X posts, install commands or just names, one per line.',
      )}
      wide
      onClose={onClose}
    >
      <div className="rs-link-form">
        <textarea
          value={input}
          rows={5}
          aria-label={t('Links, commands or names')}
          spellCheck={false}
          autoComplete="off"
          placeholder={
            'https://github.com/emilkowalski/skills\nhttps://skills.sh/expo/skills\nhttps://x.com/…/status/…\nbunx skills add owner/repo\nfigma mcp'
          }
          onChange={(event) => setInput(event.target.value)}
        />
        <div className="rs-link-actions">
          <Button variant="ghost" onClick={onMoreOptions}>
            {t('Write a Skill or MCP by hand')}
          </Button>
          <span className="rs-spacer" />
          <Button
            variant={resolve.data ? 'secondary' : 'primary'}
            disabled={!input.trim() || resolve.isPending}
            onClick={() => resolve.mutate()}
          >
            <Link2 size={15} /> {resolve.isPending ? t('Looking up…') : t('Look up')}
          </Button>
        </div>
      </div>
      {resolve.isPending && <Spinner text={t('Reading links and searching skills.sh…')} />}
      {resolve.isError && <p role="alert">{resolve.error.message}</p>}
      {resolve.data && (
        <div className="rs-resolutions">
          {resolve.data.map((resolution) => (
            <section key={resolution.input}>
              <h3 title={resolution.input}>{resolution.input}</h3>
              {resolution.note && <p className="rs-muted">{t(resolution.note)}</p>}
              <ul>
                {resolution.candidates.map((candidate) => (
                  <li key={candidate.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.has(candidate.id)}
                        onChange={() => toggle(candidate.id)}
                      />
                      <span>
                        <strong>{candidate.label}</strong>
                        <small>
                          {t(typeLabel[candidate.type])}, {t(candidate.reason)}
                        </small>
                      </span>
                      {candidate.known && (
                        <span className="rs-known">
                          <Check size={13} /> {t('In library')}
                        </span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="rs-link-footer">
            <label className="rs-check">
              <input
                type="checkbox"
                checked={importAll}
                onChange={(event) => setImportAll(event.target.checked)}
              />
              {t('Import every Skill when a whole repository is chosen')}
            </label>
            <span className="rs-spacer" />
            <Button disabled={!chosen.length || add.isPending} onClick={() => add.mutate(chosen)}>
              {add.isPending ? t('Adding…') : t('Add {{count}} selected', { count: chosen.length })}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
