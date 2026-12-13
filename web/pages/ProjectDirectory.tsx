import { ArrowRight, FolderOpen, Layers3, SearchX, Zap } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import type { ProjectSummary, projectCounts } from '../../src/core/workbench-state';
import { shortPath } from '../api';
import { ClientGroup } from '../ClientMark';
import { clientLabel } from '../client-label';
import { Button, SearchBox } from '../components';
import { countText, PAGE_SIZE } from '../format';
import { getLocale, t } from '../i18n';
import {
  type Platform,
  ProjectStamp,
  platformDescription,
  platformLabels,
  platformOrder,
  projectPlatforms,
  stackName,
} from '../ProjectIdentity';
import { Select } from '../Select';

type Inventory = ReturnType<typeof projectCounts>;

function nameParts(name: string) {
  let at = 0;
  return name.split(/(?<=[._-])/).map((part) => {
    const item = { part, at };
    at += part.length;
    return item;
  });
}

/** Keep enough of each path to distinguish checkouts with the same last two segments. */
function folderLabels(projects: ProjectSummary[]) {
  const parts = projects.map(({ path }) => shortPath(path).split(/[\\/]/).filter(Boolean));
  const frequency = new Map<string, number>();
  for (const segments of parts) {
    for (let i = Math.min(2, segments.length); i <= segments.length; i++) {
      const tail = segments.slice(-i).join('/');
      frequency.set(tail, (frequency.get(tail) ?? 0) + 1);
    }
  }
  return parts.map((segments, index) => {
    for (let i = 2; i < segments.length; i++) {
      const tail = segments.slice(-i).join('/');
      if (frequency.get(tail) === 1) return tail;
    }
    return shortPath(projects[index]!.path);
  });
}

function ProjectRow({
  project,
  folder,
  platforms,
  platform,
  inventory,
  auto,
  onInspect,
  onBrowseAssets,
  onSetup,
}: {
  project: ProjectSummary;
  folder: string;
  platforms: Platform[];
  platform: Platform;
  inventory?: Inventory[string];
  auto: boolean;
  onInspect: () => void;
  onBrowseAssets: () => void;
  onSetup: () => void;
}) {
  const { target, framework } = platformDescription(platform, project.stacks);
  const detail = [
    framework,
    ...platforms.filter((kind) => kind !== platform).map((kind) => t(platformLabels[kind])),
  ]
    .filter(Boolean)
    .join(' · ');
  const configured = Boolean(inventory?.assets);
  return (
    <li className="project-card">
      <button
        type="button"
        className="project-open"
        aria-label={t('Inspect {{name}}', { name: project.name })}
        onClick={onInspect}
      >
        <ProjectStamp stacks={project.stacks} platform={platform} />
        <span className="project-identity">
          <strong className="project-name" title={project.name}>
            {nameParts(project.name).map(({ part, at }) => (
              <Fragment key={at}>
                {at > 0 && <wbr />}
                {part}
              </Fragment>
            ))}
          </strong>
          <span className="project-path" title={project.path}>
            <bdi>{folder}</bdi>
          </span>
        </span>
      </button>
      <div className="project-platform">
        <strong>{target}</strong>
        {detail && <small>{detail}</small>}
      </div>
      <div className="project-clients">
        {inventory?.clients?.length ? (
          <ClientGroup clients={inventory.clients} />
        ) : (
          <span
            className="project-quiet"
            title={inventory ? t('No agents detected in this project') : t('Inventory unavailable')}
          >
            <span aria-hidden="true">—</span>
            <span className="sr-only">
              {inventory ? t('No agents detected in this project') : t('Inventory unavailable')}
            </span>
          </span>
        )}
      </div>
      <div className="project-assets" data-empty={(!inventory?.assets && !auto) || undefined}>
        {inventory?.assets ? (
          <button
            type="button"
            className="project-asset-link"
            title={t('View items for {{name}}', { name: project.name })}
            aria-label={`${t('View items for {{name}}', { name: project.name })}, ${countText(inventory.assets, 'item')}`}
            onClick={onBrowseAssets}
          >
            <Layers3 size={15} aria-hidden="true" />
            {inventory.assets}
          </button>
        ) : (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">
              {inventory ? countText(0, 'item') : t('Inventory unavailable')}
            </span>
          </>
        )}
        {auto && (
          <span title={t('Auto-add approved')}>
            <Zap size={13} aria-label={t('Auto-add approved')} />
          </span>
        )}
      </div>
      <button
        type="button"
        className="project-setup-link"
        onClick={onSetup}
        aria-label={t(configured ? 'Change setup for {{name}}' : 'Set up {{name}}', {
          name: project.name,
        })}
        title={t(configured ? 'Change setup for {{name}}' : 'Set up {{name}}', {
          name: project.name,
        })}
      >
        <span>{t(configured ? 'Change setup' : 'Set up')}</span>
        <ArrowRight size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

export function ProjectDirectory({
  projects,
  counts,
  approved,
  onInspect,
  onBrowseAssets,
  onSetup,
  onScan,
  scanning,
}: {
  projects: ProjectSummary[];
  counts?: Inventory;
  approved: Set<string>;
  onInspect: (id: string) => void;
  onBrowseAssets: (path: string) => void;
  onSetup: (path: string) => void;
  onScan: () => void;
  scanning: boolean;
}) {
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState<Platform | 'all'>('all');
  const [stack, setStack] = useState('all');
  const [page, setPage] = useState(0);
  const locale = getLocale();
  const ordered = useMemo(() => {
    const folders = folderLabels(projects);
    const collator = new Intl.Collator(locale, { numeric: true });
    return projects
      .map((project, i) => ({
        project,
        folder: folders[i]!,
        platforms: projectPlatforms(project.stacks),
      }))
      .sort(
        (a, b) =>
          collator.compare(a.project.name, b.project.name) ||
          collator.compare(a.project.path, b.project.path),
      );
  }, [projects, locale]);
  const available = platformOrder
    .map((kind) => ({
      kind,
      count: ordered.filter(({ platforms }) => platforms.includes(kind)).length,
    }))
    .filter(({ count }) => count);
  const needle = query.trim().toLocaleLowerCase(locale);
  const visible = ordered.filter(({ project, platforms }) => {
    if (platform !== 'all' && !platforms.includes(platform)) return false;
    if (stack !== 'all' && !project.stacks.includes(stack)) return false;
    return (
      !needle ||
      [
        project.name,
        project.path,
        ...project.stacks.flatMap((tag) => [tag, stackName(tag)]),
        ...platforms.map((kind) => t(platformLabels[kind])),
        ...(counts?.[project.id]?.clients ?? []).map(clientLabel),
      ]
        .join(' ')
        .toLocaleLowerCase(locale)
        .includes(needle)
    );
  });
  const stacks = [...new Set(projects.flatMap((project) => project.stacks))].sort((a, b) =>
    stackName(a).localeCompare(stackName(b), locale),
  );
  const lastPage = Math.max(0, Math.ceil(visible.length / PAGE_SIZE) - 1);
  const current = Math.min(page, lastPage);
  const choosePlatform = (next: Platform | 'all') => {
    setPlatform(next);
    setPage(0);
  };
  return (
    <section className="project-directory" aria-label={t('Projects')}>
      {!!projects.length && (
        <>
          <div className="project-tools">
            <SearchBox
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(0);
              }}
              placeholder={t('Find a project…')}
              label={t('Find a project…')}
            />
            {!!stacks.length && (
              <Select
                value={stack}
                onValueChange={(value) => {
                  setStack(value);
                  setPage(0);
                }}
                label={t('Filter project stack')}
                searchable
                options={[
                  { value: 'all', label: t('All stacks') },
                  ...stacks.map((value) => ({ value, label: stackName(value) })),
                ]}
              />
            )}
          </div>
          {available.length > 1 || platform !== 'all' ? (
            <nav className="project-platforms" aria-label={t('Project types')}>
              <button
                type="button"
                aria-pressed={platform === 'all'}
                onClick={() => choosePlatform('all')}
              >
                {t('All projects')} <small>{projects.length}</small>
              </button>
              {available.map(({ kind, count }) => (
                <button
                  type="button"
                  key={kind}
                  aria-pressed={platform === kind}
                  onClick={() => choosePlatform(kind)}
                >
                  {t(platformLabels[kind])} <small>{count}</small>
                </button>
              ))}
            </nav>
          ) : null}
        </>
      )}
      {visible.length ? (
        <div className="project-index">
          <div className="project-columns" aria-hidden="true">
            <span>{countText(visible.length, 'project')}</span>
            <span>{t('Platform')}</span>
            <span>{t('Used by')}</span>
            <span>{t('Items')}</span>
            <span />
          </div>
          <ul className="project-list">
            {visible
              .slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)
              .map(({ project, folder, platforms }) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  folder={folder}
                  platforms={platforms}
                  platform={platform === 'all' ? platforms[0]! : platform}
                  inventory={
                    counts && (counts[project.id] ?? { assets: 0, copies: 0, clients: [] })
                  }
                  auto={approved.has(project.id)}
                  onInspect={() => onInspect(project.id)}
                  onBrowseAssets={() => onBrowseAssets(project.path)}
                  onSetup={() => onSetup(project.path)}
                />
              ))}
          </ul>
        </div>
      ) : (
        <div className="project-empty">
          {projects.length ? (
            <SearchX size={28} aria-hidden="true" />
          ) : (
            <FolderOpen size={28} aria-hidden="true" />
          )}
          <h2>{projects.length ? t('No matching projects') : t('No projects yet')}</h2>
          {projects.length ? (
            <Button
              variant="secondary"
              onClick={() => {
                setQuery('');
                choosePlatform('all');
                setStack('all');
              }}
            >
              {t('Clear filters')}
            </Button>
          ) : (
            <>
              <p>
                {t(
                  'Scan your development folders to find existing projects, or set up a new directory.',
                )}
              </p>
              <Button variant="secondary" onClick={onScan} disabled={scanning}>
                {t('Scan this machine')}
              </Button>
            </>
          )}
        </div>
      )}
      {lastPage > 0 && (
        <div className="list-footer">
          <span>{countText(visible.length, 'project')}</span>
          <div className="button-row">
            <Button variant="ghost" disabled={current === 0} onClick={() => setPage(current - 1)}>
              {t('Previous')}
            </Button>
            <span>
              {current + 1} / {lastPage + 1}
            </span>
            <Button
              variant="ghost"
              disabled={current === lastPage}
              onClick={() => setPage(current + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
