import { useTranslations } from 'next-intl';
import type { FactsheetView } from '@ancstra/research';
import { PersonLink } from '@/components/research/shared/person-link';
import { cn } from '@/lib/utils';

export type Check = FactsheetView['checks'][number];
type CheckKey = 'title';

/** What the review found, in the reader's language. A check without a translation keeps its own text. */
export function CheckNotes({ checks, className }: { checks: Check[]; className?: string }) {
  const t = useTranslations('factsheet.checks');
  if (checks.length === 0) return null;
  return (
    <ul className={cn('space-y-0.5', className)}>
      {checks.map((c, i) => (
        <li key={`${c.code}-${i}`} className={c.severity === 'blocking' ? 'text-status-warning-text' : 'text-foreground/70'}>
          {t.has(c.code as CheckKey) ? t(c.code as CheckKey, { severity: c.severity } as never) : c.message}
          {c.person && <>{' '}<PersonLink person={c.person} /></>}
        </li>
      ))}
    </ul>
  );
}
