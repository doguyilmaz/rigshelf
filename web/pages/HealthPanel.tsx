import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { HealthIssue, HealthKind, SkillProblem } from '../../src/services/health';
import { shortPath } from '../api';
import { call } from '../app/client';
import { t } from '../i18n';

const titles: Record<HealthKind, string> = {
  'broken-link': 'Broken links',
  drift: 'Copies that drifted apart',
  'invalid-skill': 'Skills agents may skip',
  'large-instructions': 'Large always-loaded files',
  redundant: 'Redundant project copies',
};
const order: HealthKind[] = [
  'broken-link',
  'drift',
  'invalid-skill',
  'large-instructions',
  'redundant',
];
const SHOWN = 20;
const problemText: Record<SkillProblem, string> = {
  'folder-name': 'its folder name is not 1–64 lowercase letters, digits and hyphens',
  'no-description': 'it has no description, so agents cannot tell when to use it',
  'long-description': 'its description is longer than 1,024 characters',
};

function describeIssue(issue: HealthIssue): string {
  const facts = issue.facts ?? {};
  switch (issue.kind) {
    case 'broken-link':
      return t('This link points to a folder that no longer exists; agents fail to load it.');
    case 'redundant':
      return t(
        'Installed globally and in this project with the same content; the project copy is redundant.',
      );
    case 'drift':
      return facts.copies
        ? t('{{count}} copies for different agents in this project no longer match.', {
            count: facts.copies,
          })
        : t(
            'The project copy differs from the global one with the same name; agents see two versions.',
          );
    case 'invalid-skill':
      return t('Some agents may skip this Skill: {{problems}}.', {
        problems: (facts.problems ?? []).map((problem) => t(problemText[problem])).join('; '),
      });
    case 'large-instructions':
      return t(
        '{{size}} KB is loaded into every session (about {{tokens}}k tokens). Move rarely needed parts into Skills.',
        {
          size: Math.round((facts.bytes ?? 0) / 1024),
          tokens: Math.round((facts.bytes ?? 0) / 4000),
        },
      );
  }
}

/** Findings about installed setup. With `removal`, redundant copies can be added to the next plan. */
export function HealthPanel({
  projects,
  projectId,
  removal,
}: {
  projects: ProjectSummary[];
  /** Limits findings to one project. */
  projectId?: string;
  removal?: { selected: string[]; toggle: (copy: string) => void };
}): ReactNode {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => call('GET /api/v2/health'),
    staleTime: 60_000,
  });
  const issues = (health.data ?? []).filter((issue) => !projectId || issue.projectId === projectId);
  if (!issues.length) return null;
  const projectName = (id?: string) => projects.find((project) => project.id === id)?.name;
  return (
    <section className="rs-inbox-section rs-health">
      <h2>
        {t('Setup health')} <small>{issues.length}</small>
      </h2>
      <p className="rs-muted">
        {removal
          ? t(
              'Things worth tidying in what is installed. Tick a redundant copy to remove it in this plan; nothing changes until you apply.',
            )
          : t(
              'Things worth tidying in what is installed. These are notes only; nothing here changes files.',
            )}
      </p>
      <div className="rs-health-groups">
        {order.map((kind) => {
          const items = issues.filter((issue) => issue.kind === kind);
          if (!items.length) return null;
          return (
            <details key={kind} data-kind={kind}>
              <summary>
                <ChevronRight size={15} aria-hidden="true" />
                <strong>{t(titles[kind])}</strong>
                <span>{items.length}</span>
              </summary>
              <ul>
                {items.slice(0, SHOWN).map((issue) => (
                  <li key={issue.id}>
                    <strong>
                      {issue.name}
                      {projectName(issue.projectId) && (
                        <small> · {projectName(issue.projectId)}</small>
                      )}
                    </strong>
                    <p>{describeIssue(issue)}</p>
                    {issue.paths.map((path) => (
                      <code key={path} title={path}>
                        {shortPath(path)}
                      </code>
                    ))}
                    {removal && issue.removable && issue.paths[0] && (
                      <label className="check-label">
                        <input
                          type="checkbox"
                          checked={removal.selected.includes(issue.paths[0])}
                          onChange={() => removal.toggle(issue.paths[0]!)}
                        />
                        {t('Remove the project copy in this plan')}
                      </label>
                    )}
                  </li>
                ))}
                {items.length > SHOWN && (
                  <li className="rs-muted">
                    {t('{{count}} more not shown.', { count: items.length - SHOWN })}
                  </li>
                )}
              </ul>
            </details>
          );
        })}
      </div>
    </section>
  );
}
