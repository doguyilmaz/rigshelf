import { useInfiniteQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { AssetSummary } from '../../src/services/asset-model';
import { call } from '../app/client';
import { Button, Modal, Spinner } from '../components';
import { countText } from '../format';
import { t } from '../i18n';
import { AssetRow, where } from './AssetRow';

type Criteria = NonNullable<Parameters<typeof call<'GET /api/v2/assets'>>[1]>;

export function AssetCopies({
  family,
  criteria,
  projects,
  onClose,
  onOpen,
  onInstall,
  onAddToKit,
  onAsk,
}: {
  family: AssetSummary;
  criteria: Criteria;
  projects: ProjectSummary[];
  onClose: () => void;
  onOpen: (asset: AssetSummary) => void;
  onInstall: (asset: AssetSummary) => void;
  onAddToKit: (asset: AssetSummary) => void;
  onAsk: (asset: AssetSummary) => void;
}): ReactNode {
  const query = useInfiniteQuery({
    queryKey: ['assets', 'members', family.id, criteria],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      call(
        'GET /api/v2/assets',
        {
          ...criteria,
          family: family.id,
          view: 'members',
          offset: pageParam,
          limit: 40,
        },
        { signal },
      ),
    getNextPageParam: (page) =>
      page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined,
  });
  const variants = new Map<string, AssetSummary[]>();
  for (const page of query.data?.pages ?? [])
    for (const item of page.items) {
      const key = item.digest ?? item.id;
      const members = variants.get(key) ?? [];
      members.push(item);
      variants.set(key, members);
    }
  return (
    <Modal title={family.name} subtitle={t('Versions and locations')} onClose={onClose} wide>
      {query.isPending && <Spinner text={t('Loading…')} />}
      {query.isError && (
        <div role="alert">
          {query.error.message}{' '}
          <Button onClick={() => void query.refetch()}>{t('Try again')}</Button>
        </div>
      )}
      {query.isSuccess && !variants.size && <p>{t('Nothing matches these filters.')}</p>}
      {[...variants].map(([key, members], order) => (
        <section className="rs-variant" key={key}>
          <h3>
            {members[0]?.digest
              ? t('Variant {{number}}', { number: order + 1 })
              : t('Content unavailable')}
            {members[0]?.digest && <small className="rs-tag">{key.slice(0, 12)}</small>}
          </h3>
          <ul className="rs-asset-list">
            {members.map((member) => {
              const title = member.documentId
                ? where(member, projects)
                : (member.source?.name ?? member.name);
              const places = member.places ?? [];
              return (
                <AssetRow
                  key={member.id}
                  title={title}
                  asset={{
                    ...member,
                    description: [
                      member.name !== family.name ? member.name : undefined,
                      member.revisionLabel,
                      member.path ?? member.description,
                      ...(member.sourceNames ?? []).filter((name) => name !== title),
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  }}
                  projects={projects}
                  onOpen={() => onOpen(member)}
                  onInstall={() => onInstall(member)}
                  onAddToKit={() => onAddToKit(member)}
                  onAsk={() => onAsk(member)}
                >
                  {places.length > (member.documentId ? 1 : 0) && (
                    <details>
                      <summary>{countText(places.length, 'location')}</summary>
                      <ul>
                        {places.map((place) => (
                          <li key={JSON.stringify(place)}>
                            <strong>
                              {projects.find((project) => project.id === place.projectId)?.name ??
                                t('Global')}{' '}
                              · {place.provider}
                            </strong>
                            <code>{place.path}</code>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </AssetRow>
              );
            })}
          </ul>
        </section>
      ))}
      {query.hasNextPage && (
        <Button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {t('Show more')}
        </Button>
      )}
    </Modal>
  );
}
