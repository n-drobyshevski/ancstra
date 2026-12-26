'use client';

import { useTranslations } from 'next-intl';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';
import { useActiveThread } from '@/lib/research/active-thread';
import { useThreadList } from '@/lib/research/use-thread-list';

/** Switch the current thread among the open ones; the rest are on the list page. */
export function ThreadQuickSwitcher() {
  const t = useTranslations('research.threads.current');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('switch')}><ChevronDownIcon aria-hidden /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
        <OpenThreads />
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href="/research/threads">{t('all')}</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function OpenThreads() {
  const t = useTranslations('research.threads.current');
  // Mounted with the open menu, so every opening reads the list anew.
  const { threads, loading } = useThreadList({ status: 'active' });
  const { thread: current, setActive } = useActiveThread();
  const { run } = useAction();
  if (loading) return <div className="px-2 py-2" aria-busy="true"><Skeleton className="h-4 w-full" /></div>;
  if (!threads?.length) return <p className="px-2 py-1.5 text-sm text-muted-foreground">{t('none')}</p>;
  return threads.map((thread) => (
    <DropdownMenuItem
      key={thread.id}
      onSelect={() => { if (thread.id !== current?.id) run(() => setActive(thread.id), { refresh: false }); }}
      aria-current={thread.id === current?.id || undefined}
    >
      <CheckIcon aria-hidden className={thread.id === current?.id ? undefined : 'invisible'} />
      <span className="min-w-0 truncate">{thread.title}</span>
    </DropdownMenuItem>
  ));
}
