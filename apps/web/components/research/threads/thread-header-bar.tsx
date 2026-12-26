'use client';

import { useTranslations } from 'next-intl';
import { textLink } from '@/components/research/shared/person-link';
import { useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Link, usePathname } from '@/i18n/navigation';
import { useActiveThread } from '@/lib/research/active-thread';
import { ThreadQuickSwitcher } from './thread-quick-switcher';

/** Names the thread that decisions are being logged to, on every research page. */
export function ThreadHeaderBar() {
  const t = useTranslations('research.threads.current');
  const { thread, setActive } = useActiveThread();
  const { pending, run } = useAction();
  const pathname = usePathname();
  if (!thread) return null;
  const here = pathname === `/research/threads/${thread.id}`;

  return (
    <div className="sticky top-(--app-chrome-h) z-30 border-b border-border bg-background px-4 py-1 md:px-6">
      <div className="flex items-center gap-x-3 text-sm">
        <p className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-muted-foreground">{t('bar')}</span>
          {here
            ? <span className="truncate font-medium">{thread.title}</span>
            : <Link href={`/research/threads/${thread.id}`} className={`${textLink} truncate font-medium`}>{thread.title}</Link>}
        </p>
        <ThreadQuickSwitcher />
        {/* The thread's own page has this button in its heading. */}
        {!here && (
          <Button variant="ghost" className="ml-auto max-sm:hidden" disabled={pending} onClick={() => run(() => setActive(null), { refresh: false })}>
            {t('stop')}
          </Button>
        )}
      </div>
    </div>
  );
}
