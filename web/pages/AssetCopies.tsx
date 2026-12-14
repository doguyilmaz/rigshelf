import type { ReactNode } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { AssetSummary } from '../../src/services/asset-model';
import { formatDate } from '../api';
import { clientLabel } from '../client-label';
import { Button, Modal, Spinner } from '../components';
import { copiesText, countText } from '../format';
import { t } from '../i18n';
import { AssetRow, type KitTarget, where } from './AssetRow';
import { shortRevision } from './update-versions';
import { type MemberCriteria, useAssetMembers } from './useAssetMembers';

/** When the newest of these copies was saved; versions are listed newest first. */
const savedAt = (members: AssetSummary[]) =>
  members
    .map((member) => member.updatedAt)
    .filter((value) => value !== undefined)
    .sort()
    .at(-1);

export function AssetCopies({
  family,
  criteria,
  projects,
  onClose,
  onOpen,
  onInstall,
  onAddToKit,
  onAsk,
  projectFor,
  subtitle,
}: {
  family: AssetSummary;
  criteria: MemberCriteria;
  projects: ProjectSummary[];
  onClose: () => void;
  onOpen: (asset: AssetSummary) => void;
  onInstall?: (asset: AssetSummary) => void;
  onAddToKit?: (asset: AssetSummary) => void;
  onAsk?: (asset: AssetSummary) => void;
  projectFor?: (asset: AssetSummary) => KitTarget | undefined;
  subtitle?: string;
}): ReactNode {
  const query = useAssetMembers(family.id, criteria);
  const variants = new Map<string, AssetSummary[]>();
  for (const page of query.data?.pages ?? [])
    for (const item of page.items) {
      const key = item.digest ?? item.id;
      const members = variants.get(key) ?? [];
      members.push(item);
      variants.set(key, members);
    }
  const ordered = [...variants].sort(([, left], [, right]) =>
    (savedAt(right) ?? '').localeCompare(savedAt(left) ?? ''),
  );
  const sameDay = new Map<string, number>();
  for (const [, members] of ordered) {
    const day = savedAt(members)?.slice(0, 10);
    if (day) sameDay.set(day, (sameDay.get(day) ?? 0) + 1);
  }
  return (
    <Modal
      title={family.name}
      subtitle={
        subtitle ??
        (variants.size > 1
          ? t('{{count}} different versions on this machine', { count: variants.size })
          : t('Where this is installed'))
      }
      onClose={onClose}
    >
      {query.isPending && <Spinner text={t('Loading…')} />}
      {query.isError && (
        <div role="alert">
          {query.error.message}{' '}
          <Button onClick={() => void query.refetch()}>{t('Try again')}</Button>
        </div>
      )}
      {query.isSuccess && !variants.size && <p>{t('Nothing matches these filters.')}</p>}
      {query.hasNextPage && query.data && (
        <p className="rs-muted">
          {t('Showing {{count}} of {{total}}', {
            count: query.data.pages.reduce((total, page) => total + page.items.length, 0),
            total: query.data.pages[0].total,
          })}
        </p>
      )}
      {ordered.map(([key, members], order) => {
        const saved = savedAt(members);
        return (
          <details className="rs-variant" key={key} open={members.length === 1}>
            <summary>
              <strong>
                {!members[0]?.digest
                  ? t('Content unavailable')
                  : variants.size === 1
                    ? t('One version')
                    : saved
                      ? t('Version saved {{date}}', { date: formatDate(saved) })
                      : t('Version {{number}}', { number: order + 1 })}
              </strong>
              {members[0]?.digest && (!saved || sameDay.get(saved.slice(0, 10))! > 1) && (
                <code title={members[0].revisionLabel ?? key}>
                  {shortRevision(members[0].revisionLabel ?? key)}
                </code>
              )}
              <span>
                {members[0]?.documentId
                  ? countText(members.length, 'file')
                  : copiesText(
                      members.reduce(
                        (total, member) => total + (member.places?.length ?? member.installCount),
                        0,
                      ),
                    )}
              </span>
            </summary>
            <ul className="rs-asset-list">
              {members.map((member) => {
                const title = member.documentId
                  ? where(member, projects)
                  : member.source && member.source.type !== 'local'
                    ? t('From {{source}}', { source: member.source.name })
                    : member.source
                      ? t('Found on this machine')
                      : member.name;
                const places = member.places ?? [];
                return (
                  <AssetRow
                    key={member.id}
                    title={title}
                    labelled
                    asset={{
                      ...member,
                      description: [
                        member.name !== family.name ? member.name : undefined,
                        member.path ?? member.description,
                        ...(member.sourceNames ?? []).filter(
                          (name) => name !== member.source?.name,
                        ),
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    }}
                    projects={projects}
                    onOpen={() => onOpen(member)}
                    onInstall={onInstall && (() => onInstall(member))}
                    onAddToKit={onAddToKit && (() => onAddToKit(member))}
                    onAsk={onAsk && (() => onAsk(member))}
                    project={projectFor?.(member)}
                  >
                    {places.length > (member.documentId ? 1 : 0) && (
                      <details>
                        <summary>{copiesText(places.length)}</summary>
                        <ul>
                          {places.map((place) => (
                            <li key={JSON.stringify(place)}>
                              <strong>
                                {projects.find((project) => project.id === place.projectId)?.name ??
                                  t('Global')}{' '}
                                · {clientLabel(place.provider)}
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
          </details>
        );
      })}
      {query.hasNextPage && (
        <Button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {t('Show more')}
        </Button>
      )}
    </Modal>
  );
}
