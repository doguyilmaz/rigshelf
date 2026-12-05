import { getLocale, t } from './i18n';
export const PAGE_SIZE = 40;
/** Installed copies of one item, wherever they are. */
export const copiesText = (count: number): string =>
  count === 1 ? t('1 copy') : t('{{count}} copies', { count: count.toLocaleString(getLocale()) });
export const countText = (count: number, singular: string, plural = `${singular}s`): string =>
  `${count.toLocaleString(getLocale())} ${t(getLocale() === 'tr' || count === 1 ? singular : plural)}`;
