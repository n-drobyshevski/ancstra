'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { formatDay } from '@/components/research/shared/dates';
import { textLink } from '@/components/research/shared/person-link';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';
import { useFactsheets } from '@/lib/research/factsheet-client';

/** Factsheets that hold facts about this person; each opens on the Factsheets page. */
export function FactsheetsTab({ personId }: { personId: string }) {
  const t = useTranslations('factsheet');
  const tr = useTranslations('research');
  const format = useFormatter();
  const { factsheets, isLoading, error, loaded } = useFactsheets(personId);

  if (error) return <p role="alert" className="text-sm">{tr('failed')}</p>;
  if (isLoading || !loaded) {
    return <div className="max-w-3xl space-y-3" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;
  }
  if (factsheets.length === 0) return <p className="max-w-prose text-sm text-muted-foreground">{t('tab.none')}</p>;

  return (
    <ul className="max-w-3xl divide-y divide-border border-y border-border">
      {factsheets.map((f) => (
        <li key={f.id} className="py-2.5">
          <div className="flex items-start justify-between gap-3">
            <Link href={`/research/factsheets?fs=${f.id}`} className={`${textLink} min-w-0 text-sm font-medium wrap-break-word`}>{f.title}</Link>
            {f.status !== 'draft' && <FactsheetStatusLabel status={f.status} />}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('updated', { date: formatDay(format, f.updatedAt) })}</p>
        </li>
      ))}
    </ul>
  );
}
