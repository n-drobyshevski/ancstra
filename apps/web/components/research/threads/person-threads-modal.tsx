'use client';

import { use, useMemo, Suspense } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ThreadStatus } from '@ancstra/research';
import { formatDay } from '@/components/research/shared/dates';
import { textLink } from '@/components/research/shared/person-link';
import { ThreadStatusLabel } from '@/components/research/shared/status-label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';

interface PersonThread {
  id: string;
  title: string;
  status: ThreadStatus;
  lastTouchedAt: string;
}

interface PersonThreadsModalProps {
  personId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Threads in which a person of the tree came up. Opened from the tree's context menu. */
export function PersonThreadsModal({ personId, open, onOpenChange }: PersonThreadsModalProps) {
  const t = useTranslations('research.threads.ofPerson');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('title')}</DialogTitle></DialogHeader>
        {open && personId && <PersonThreads personId={personId} />}
      </DialogContent>
    </Dialog>
  );
}

function PersonThreads({ personId }: { personId: string }) {
  const threads = useMemo(
    () => fetch(`/api/persons/${personId}/threads`)
      .then(async (r) => (r.ok ? ((await r.json()).threads as PersonThread[]) : null))
      .catch(() => null),
    [personId],
  );
  return <Suspense fallback={<Skeleton className="h-10 w-full" />}><ThreadLinks threads={threads} /></Suspense>;
}

function ThreadLinks({ threads: promise }: { threads: Promise<PersonThread[] | null> }) {
  const t = useTranslations('research.threads');
  const format = useFormatter();
  const threads = use(promise);
  if (!threads) return <p role="alert">{t('loadFailed')}</p>;
  if (threads.length === 0) return <p className="text-muted-foreground">{t('ofPerson.none')}</p>;
  return (
    <ul className="divide-y divide-border">
      {threads.map((thread) => (
        <li key={thread.id} className="py-2.5">
          <Link href={`/research/threads/${thread.id}`} className={`${textLink} font-medium wrap-break-word`}>{thread.title}</Link>{' '}
          {thread.status !== 'active' && <ThreadStatusLabel status={thread.status} />}
          <p className="mt-0.5 text-xs text-muted-foreground">{t('lastActivity', { date: formatDay(format, thread.lastTouchedAt) })}</p>
        </li>
      ))}
    </ul>
  );
}
