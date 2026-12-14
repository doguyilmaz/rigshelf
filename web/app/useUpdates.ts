import { useQuery } from '@tanstack/react-query';
import { t } from '../i18n';
import { call } from './client';

export function useUpdates(project?: string) {
  return useQuery({
    queryKey: project ? ['updates', project] : ['updates'],
    queryFn: async ({ signal }) => {
      const result = await call('GET /api/v2/updates', { project }, { signal });
      if (
        result.groups.some((group) =>
          group.installs.some((install) => !install.digest || !install.folder),
        )
      )
        throw new Error(t('Restart Rigshelf to load the new update service, then try again.'));
      const assetCount = new Set(
        result.groups.map((group) => JSON.stringify([group.kind, group.name])),
      ).size;
      return { ...result, assetCount };
    },
  });
}
