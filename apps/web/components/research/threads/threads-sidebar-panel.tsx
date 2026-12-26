'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { formatDay } from '@/components/research/shared/dates';
import { textLink } from '@/components/research/shared/person-link';
import { useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';
import { useActiveThread } from '@/lib/research/active-thread';
import { useThreadList } from '@/lib/research/use-thread-list';

/**
 * Open threads beside the tree. Working on one highlights the people it has
 * touched on the canvas.
 */
export function ThreadsSidebarPanel() {
  const t = useTranslations('research.threads');
  const format = useFormatter();
  const { thread: current, setActive } = useActiveThread();
  const { threads, loading, error, refetch } = useThreadList({ status: 'active' });
  const { pending, run } = useAction();

  if (loading) {
    return <div className="space-y-4 px-3 py-3" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-full" />)}</div>;
  }
  if (error) {
    return (
      <div className="space-y-2 px-3 py-3 text-sm">
        <p>{t('loadFailed')}</p>
        <Button variant="outline" onClick={() => void refetch()}>{t('timeline.retry')}</Button>
      </div>
    );
  }
  return (
    <div className="px-3 py-1">
      {!threads?.length
        ? <p className="py-2 text-sm text-muted-foreground">{t('sidebarEmpty')}</p>
        : (
          <ul className="divide-y divide-border">
            {threads.map((thread) => {
              const isCurrent = current?.id === thread.id;
              return (
                <li key={thread.id} className="py-2.5">
                  <Link href={`/research/threads/${thread.id}`} className={`${textLink} text-sm font-medium wrap-break-word`}>{thread.title}</Link>
                  <p className="mt-0.5 text-xs text-muted-foreground">{t('lastActivity', { date: formatDay(format, thread.updatedAt) })}</p>
                  <Button
                    size="sm"
                    variant={isCurrent ? 'secondary' : 'outline'}
                    className="mt-1.5"
                    aria-pressed={isCurrent}
                    disabled={pending}
                    onClick={() => run(() => setActive(isCurrent ? null : thread.id), { refresh: false })}
                  >
                    {t(isCurrent ? 'hideOnTree' : 'showOnTree')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      <Link href="/research/threads" className={`${textLink} my-2 inline-block text-sm`}>{t('current.all')}</Link>
    </div>
  );
}
