import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Settings2 } from 'lucide-react';
import { type ReactNode, useDeferredValue, useState } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { AssetSummary } from '../../src/services/asset-model';
import { Modal, SearchBox } from '../components';
import { countText } from '../format';
import { getLocale, t } from '../i18n';
import type { Page } from '../main';
import { ProjectStamp } from '../ProjectIdentity';
import { kindIcons, kindNames } from '../pages/AssetRow';
import { call } from './client';
import { navigation } from './Sidebar';

const MIN_QUERY = 2;
const ITEM_LIMIT = 8;
/** The Library answers in name order, so enough rows are fetched to put name matches first here. */
const ITEM_FETCH = 60;
const PROJECT_LIMIT = 6;

/** One search over Library items, projects and pages; an item opens the Library filtered to it. */
export function SearchPalette({
  projects,
  onPage,
  onProject,
  onLibrary,
  onClose,
}: {
  projects: ProjectSummary[];
  onPage: (page: Page) => void;
  onProject: (path: string) => void;
  onLibrary: (query: string, asset?: AssetSummary) => void;
  onClose: () => void;
}): ReactNode {
  const [query, setQuery] = useState('');
  const term = useDeferredValue(query.trim());
  const searching = term.length >= MIN_QUERY;
  const items = useQuery({
    queryKey: ['palette', term],
    queryFn: ({ signal }) =>
      call(
        'GET /api/v2/assets',
        {
          kind: 'all',
          shelf: 'all',
          scope: 'all',
          bundled: 'false',
          q: term,
          view: 'families',
          offset: 0,
          limit: ITEM_FETCH,
        },
        { signal },
      ),
    enabled: searching,
    placeholderData: keepPreviousData,
  });
  const locale = getLocale();
  const folded = term.toLocaleLowerCase(locale);
  const pages = [
    ...navigation,
    { id: 'settings' as const, name: 'Settings', icon: Settings2 },
  ].filter((item) => t(item.name).toLocaleLowerCase(locale).includes(folded));
  const matchingProjects = projects
    .filter((project) => project.name.toLocaleLowerCase(locale).includes(folded))
    .slice(0, PROJECT_LIMIT);
  const nameRank = (name: string) => {
    const value = name.toLocaleLowerCase(locale);
    return value === folded ? 0 : value.startsWith(folded) ? 1 : value.includes(folded) ? 2 : 3;
  };
  const found = searching
    ? [...(items.data?.items ?? [])]
        .sort((left, right) => nameRank(left.name) - nameRank(right.name))
        .slice(0, ITEM_LIMIT)
    : [];
  const total = searching ? (items.data?.total ?? 0) : 0;
  const empty =
    searching && items.isSuccess && !found.length && !pages.length && !matchingProjects.length;
  return (
    <Modal title={t('Search')} onClose={onClose}>
      <SearchBox
        value={query}
        onChange={setQuery}
        placeholder={t('Search your library, projects and pages…')}
        autoFocus
      />
      <div className="command-results">
        {found.length > 0 && <p className="command-group">{t('Library')}</p>}
        {found.map((asset) => {
          const Icon = kindIcons[asset.kind];
          return (
            <button type="button" key={asset.id} onClick={() => onLibrary(asset.name, asset)}>
              <Icon size={17} />
              <span>
                <strong translate="no">{asset.name}</strong>
                {asset.description && asset.description !== asset.name && (
                  <small>{asset.description}</small>
                )}
              </span>
              <small>{t(kindNames[asset.kind])}</small>
            </button>
          );
        })}
        {total > found.length && (
          <button type="button" onClick={() => onLibrary(term)}>
            <ArrowUpRight size={17} />
            <span>{t('See all {{count}} results in Library', { count: total })}</span>
          </button>
        )}
        {matchingProjects.length > 0 && <p className="command-group">{t('Projects')}</p>}
        {matchingProjects.map((project) => (
          <button type="button" key={project.id} onClick={() => onProject(project.path)}>
            <ProjectStamp stacks={project.stacks} small />
            <span>
              <strong translate="no">{project.name}</strong>
            </span>
            <small>{t('Set up project')}</small>
          </button>
        ))}
        {pages.length > 0 && <p className="command-group">{t('Pages')}</p>}
        {pages.map((item) => (
          <button type="button" key={item.id} onClick={() => onPage(item.id)}>
            <item.icon size={17} />
            <span>
              <strong>{t(item.name)}</strong>
            </span>
          </button>
        ))}
        {searching && !empty && (
          <p className="sr-only" role="status">
            {countText(found.length + matchingProjects.length + pages.length, 'result')}
          </p>
        )}
        {empty && (
          <p className="command-empty" role="status">
            {t('Nothing found for “{{query}}”.', { query: term })}
          </p>
        )}
      </div>
    </Modal>
  );
}
