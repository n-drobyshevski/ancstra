import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getInbox, getThread, INBOX_ITEM_TYPES, namePersons, type InboxItemType } from '@ancstra/research';
import { InboxEmpty } from '@/components/inbox/inbox-empty';
import { InboxList } from '@/components/inbox/inbox-list';
import { FilterTabs } from '@/components/research/shared/filter-tabs';
import { textLink } from '@/components/research/shared/person-link';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';

const PAGE = 50;

export interface InboxSearchParams {
  type?: string;
  threadId?: string;
  personId?: string;
  show?: string;
}

/**
 * Data and layout of `/inbox`. `setRequestLocale` is repeated here because the
 * layout's call does not reach through Suspense.
 */
export async function InboxPageSection({ locale, searchParams }: { locale: Locale; searchParams: InboxSearchParams }) {
  setRequestLocale(locale);
  const ctx = await requirePagePermission('ai:research');
  const [db, t] = await Promise.all([getFamilyDb(ctx.dbFilename), getTranslations('inbox')]);

  const type = INBOX_ITEM_TYPES.find((v) => v === searchParams.type);
  const { threadId, personId } = searchParams;
  const show = Math.max(PAGE, Number.parseInt(searchParams.show ?? '', 10) || PAGE);
  const { items, counts, hasMore } = await getInbox(db, { type, threadId, personId, limit: show });

  const href = (next: { type?: InboxItemType; show?: number; everything?: boolean }) => {
    const q = new URLSearchParams();
    if (next.type) q.set('type', next.type);
    if (threadId && !next.everything) q.set('threadId', threadId);
    if (personId && !next.everything) q.set('personId', personId);
    if (next.show) q.set('show', String(next.show));
    return q.size > 0 ? `/inbox?${q}` : '/inbox';
  };

  const scoped = Boolean(threadId || personId);
  let scope: string | null = null;
  if (personId) {
    const name = (await namePersons(db, [personId])).get(personId)?.name;
    scope = t('filter.person', { name: name ?? '?' });
  } else if (threadId) {
    const thread = threadId === 'untriaged' ? null : await getThread(db, threadId);
    scope = thread ? t('filter.thread', { title: thread.title }) : t('filter.none');
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {scope && (
        <p className="text-sm">
          {scope}
          {'. '}
          <Link href={href({ type, everything: true })} className={textLink}>{t('filter.clear')}</Link>
        </p>
      )}
      {counts.total === 0 && !scoped
        ? <InboxEmpty />
        : (
          <>
            <FilterTabs
              label={t('tabs.label')}
              tabs={[
                { key: 'all', label: t('tabs.all'), count: counts.total, href: href({}), current: !type },
                ...INBOX_ITEM_TYPES.map((v) => ({
                  key: v, label: t(`tabs.${v}`), count: counts.byType[v], href: href({ type: v }), current: type === v,
                })),
              ]}
            />
            {items.length === 0
              ? <p className="py-6 text-sm text-muted-foreground">{t('emptyFiltered')}</p>
              : <InboxList items={items} showThread={!threadId} />}
            {hasMore && (
              <Button variant="outline" asChild>
                <Link href={href({ type, show: show + PAGE })} scroll={false}>{t('more')}</Link>
              </Button>
            )}
          </>
        )}
    </div>
  );
}
