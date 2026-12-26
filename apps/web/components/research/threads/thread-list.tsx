import { useFormatter, useTranslations } from 'next-intl';
import type { ThreadListEntry } from '@ancstra/research';
import { formatDay } from '@/components/research/shared/dates';
import { ThreadStatusLabel } from '@/components/research/shared/status-label';
import { Link } from '@/i18n/navigation';

export function ThreadList({ threads }: { threads: ThreadListEntry[] }) {
  const t = useTranslations('research.threads');
  const tp = useTranslations('research.person');
  const format = useFormatter();
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
      {threads.map((thread) => {
        const counts = [
          thread.openCount > 0 && t('counts.toDecide', { count: thread.openCount }),
          thread.searchCount > 0 && t('counts.searches', { count: thread.searchCount }),
          thread.sourceCount > 0 && t('counts.sources', { count: thread.sourceCount }),
          thread.factsheetCount > 0 && t('counts.factsheets', { count: thread.factsheetCount }),
          t('lastActivity', { date: formatDay(format, thread.updatedAt) }),
        ].filter(Boolean);
        return (
          <li
            key={thread.id}
            className="relative px-4 py-3.5 first:rounded-t-lg last:rounded-b-lg hover:bg-muted/40 has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring"
          >
            <div className="flex items-start justify-between gap-3">
              <h2 className="min-w-0 text-base font-medium text-pretty wrap-break-word">
                {/* The whole row opens the thread; the link's name stays its title. */}
                <Link href={`/research/threads/${thread.id}`} className="outline-none after:absolute after:inset-0">
                  {thread.title}
                </Link>
              </h2>
              {thread.status !== 'active' && <ThreadStatusLabel status={thread.status} />}
            </div>
            {thread.seedPerson && (
              <p className="mt-0.5 text-sm">{t('about', { name: thread.seedPerson.name ?? tp('unnamed') })}</p>
            )}
            {thread.summary && (
              <p className="mt-1 line-clamp-2 max-w-prose text-sm text-muted-foreground">{thread.summary}</p>
            )}
            <p className="mt-1.5 text-xs text-muted-foreground">{counts.join(' · ')}</p>
          </li>
        );
      })}
    </ul>
  );
}
