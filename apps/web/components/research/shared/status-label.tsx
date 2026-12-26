import { useTranslations } from 'next-intl';
import type { FactsheetStatus } from '@ancstra/db';
import type { ThreadStatus } from '@ancstra/research';
import { cn } from '@/lib/utils';

const NEUTRAL = 'bg-status-neutral-bg text-status-neutral-text';
const DONE = 'bg-status-success-bg text-status-success-text';

const pill = (tone: string) => cn('inline-block shrink-0 rounded px-1.5 py-0.5 text-xs font-medium', tone);

/** Green means "can go into the tree"; every other status is plain. */
export function FactsheetStatusLabel({ status }: { status: FactsheetStatus }) {
  const t = useTranslations('research.factsheetStatus');
  return <span className={pill(status === 'ready' ? DONE : NEUTRAL)}>{t(status)}</span>;
}

/** Green means "answered"; every other status is plain. */
export function ThreadStatusLabel({ status }: { status: ThreadStatus }) {
  const t = useTranslations('research.threadStatus');
  return <span className={pill(status === 'resolved' ? DONE : NEUTRAL)}>{t(status)}</span>;
}
