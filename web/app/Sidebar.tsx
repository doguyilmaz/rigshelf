import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpCircle,
  BookOpen,
  Boxes,
  FolderOpen,
  History,
  Inbox,
  LibraryBig,
  ListFilter,
  type LucideIcon,
  MessageSquare,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Shapes,
  Sun,
  SunMoon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { brand } from '../../src/core/brand';
import { BrandMark } from '../BrandMark';
import { countText } from '../format';
import { t } from '../i18n';
import type { Page } from '../main';
import { call } from './client';
import { setAppearance, type ThemeMode, useAppearance } from './theme';
import { useUpdates } from './useUpdates';

interface Item {
  id: Page;
  name: string;
  icon: LucideIcon;
}
export const primaryNavigation: Item[] = [
  { id: 'inbox', name: 'Inbox', icon: Inbox },
  { id: 'library', name: 'Library', icon: LibraryBig },
  { id: 'presets', name: 'Kits', icon: Shapes },
  { id: 'projects', name: 'Projects', icon: FolderOpen },
  { id: 'assistant', name: 'Assistant', icon: MessageSquare },
];
export const secondaryNavigation: Item[] = [
  { id: 'setup', name: 'Set up a project', icon: Plus },
  { id: 'activity', name: 'Activity', icon: History },
];
/** Pages most people rarely need; folded in the sidebar, always in search. */
export const moreNavigation: Item[] = [
  { id: 'directives', name: 'Directives', icon: ListFilter },
  { id: 'sources', name: 'Sources', icon: Boxes },
];
export const navigation = [...primaryNavigation, ...secondaryNavigation, ...moreNavigation];

const nextMode: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };
const modeIcon: Record<ThemeMode, LucideIcon> = { system: SunMoon, light: Sun, dark: Moon };

export function Sidebar({
  page,
  navigate,
  onSearch,
  onGuide,
  onRefresh,
  remote,
}: {
  page: Page;
  navigate: (page: Page) => void;
  onSearch: () => void;
  onGuide: () => void;
  onRefresh: () => void;
  remote?: string;
}): ReactNode {
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => call('GET /api/v2/inbox') });
  const updates = useUpdates();
  const release = useQuery({
    queryKey: ['release'],
    queryFn: () => call('GET /api/v2/release'),
    staleTime: 60 * 60 * 1000,
  });
  const badges: Partial<Record<Page, number>> = {
    inbox:
      (inbox.data ? inbox.data.counts.added + inbox.data.counts.changed : 0) +
      (updates.data?.assetCount ?? 0),
  };
  const appearance = useAppearance();
  const ModeIcon = modeIcon[appearance.mode];
  const link = (item: Item) => {
    const count = badges[item.id];
    return (
      <a
        key={item.id}
        href={`#${item.id}`}
        className="rs-nav-link"
        aria-label={t(item.name)}
        aria-description={count ? countText(count, 'item') : undefined}
        aria-current={page === item.id ? 'page' : undefined}
        onClick={(event) => {
          event.preventDefault();
          navigate(item.id);
        }}
      >
        <item.icon size={16} aria-hidden />
        <span>{t(item.name)}</span>
        {count ? <span className="rs-nav-count">{count > 99 ? '99+' : count}</span> : null}
      </a>
    );
  };
  return (
    <aside className="rs-sidebar">
      <button
        type="button"
        className="rs-brand"
        aria-label={t('{{brand}} Inbox', { brand: brand.name })}
        onClick={() => navigate('inbox')}
      >
        <BrandMark size={22} />
        <span>{brand.name}</span>
        {remote && <small title={t('Remote machine')}>{remote}</small>}
      </button>
      <button
        type="button"
        className="rs-search-trigger"
        aria-label={t('Search')}
        onClick={onSearch}
      >
        <Search size={15} aria-hidden />
        <span>{t('Search')}</span>
        <kbd>⌘K</kbd>
      </button>
      <nav aria-label={t('Main')} className="rs-nav">
        {primaryNavigation.map(link)}
      </nav>
      <nav aria-label={t('Tools')} className="rs-nav rs-nav-secondary">
        {secondaryNavigation.map(link)}
        <details className="rs-nav-more" open={moreNavigation.some((item) => item.id === page)}>
          <summary>{t('More')}</summary>
          {moreNavigation.map(link)}
        </details>
      </nav>
      {release.data?.latest && (
        <a
          className="rs-release"
          href={`https://github.com/doguyilmaz/rigshelf/releases/tag/v${release.data.latest}`}
          target="_blank"
          rel="noreferrer"
        >
          <ArrowUpCircle size={15} aria-hidden />
          <span>
            {t('Rigshelf {{version}} is available', { version: release.data.latest })}
            <code title={release.data.command}>{release.data.command}</code>
          </span>
        </a>
      )}
      <div className="rs-sidebar-foot">
        {link({ id: 'settings', name: 'Settings', icon: Settings2 })}
        <button
          type="button"
          className="rs-icon-button rs-refresh"
          aria-label={t('Refresh workbench')}
          title={t('Refresh workbench')}
          onClick={onRefresh}
        >
          <RefreshCw size={16} />
        </button>
        <button
          type="button"
          className="rs-icon-button"
          aria-label={t('Getting started')}
          title={t('Getting started')}
          onClick={onGuide}
        >
          <BookOpen size={16} />
        </button>
        <button
          type="button"
          className="rs-icon-button"
          onClick={() => setAppearance({ mode: nextMode[appearance.mode] })}
          aria-label={t('Theme: {{mode}}', { mode: t(appearance.mode) })}
          title={t('Theme: {{mode}}', { mode: t(appearance.mode) })}
        >
          <ModeIcon size={16} />
        </button>
      </div>
    </aside>
  );
}
