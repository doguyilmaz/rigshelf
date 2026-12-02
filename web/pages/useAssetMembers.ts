import { useInfiniteQuery } from '@tanstack/react-query';
import { call } from '../app/client';
export type MemberCriteria = NonNullable<Parameters<typeof call<'GET /api/v2/assets'>>[1]>;

export function useAssetMembers(familyId: string, criteria: MemberCriteria) {
  return useInfiniteQuery({
    queryKey: ['assets', 'members', familyId, criteria],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      call(
        'GET /api/v2/assets',
        {
          ...criteria,
          family: familyId,
          view: 'members',
          offset: pageParam,
          limit: 40,
        },
        { signal },
      ),
    getNextPageParam: (page) =>
      page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined,
  });
}
