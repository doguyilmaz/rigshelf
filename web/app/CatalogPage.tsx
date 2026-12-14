import { queryOptions, useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo } from 'react';
import { type AppState, catalogState } from '../api';
import { Button, Spinner } from '../components';
import { t } from '../i18n';
import type { PageProps } from '../main';

export type ShellState = Omit<
  AppState,
  keyof Awaited<ReturnType<typeof catalogState>> | 'globalAiFiles' | 'globalAiWarnings'
>;
export type ShellProps = Omit<PageProps, 'state'> & { state: ShellState };

export const catalogQuery = queryOptions({
  queryKey: ['workbench-catalog'],
  queryFn: ({ signal }) => catalogState(signal),
  staleTime: Infinity,
});

/** Only readers that use the legacy catalog subscribe to its full metadata. */
export function CatalogPage({
  shell,
  children,
}: {
  shell: ShellProps;
  children: (props: PageProps) => ReactNode;
}) {
  const catalog = useQuery(catalogQuery);
  const state = useMemo(
    () => catalog.data && { ...shell.state, ...catalog.data },
    [shell.state, catalog.data],
  );
  if (!state && catalog.isError)
    return (
      <div role="alert">
        <p>{catalog.error.message}</p>
        <Button onClick={() => void catalog.refetch()}>{t('Try again')}</Button>
      </div>
    );
  return state ? children({ ...shell, state }) : <Spinner text={t('Loading your library…')} />;
}
