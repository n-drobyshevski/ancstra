'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { formatDay } from '@/components/research/shared/dates';
import { useFactTypeLabel, useFactValue } from '@/components/research/shared/labels';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';
import { usePersonRecords } from '@/lib/research/evidence-client';
import { hostOf } from '@/lib/research/link-display';
import { cn } from '@/lib/utils';
import { AddRecordButton } from './add-record-button';

const FACTS_SHOWN = 6;

/** The records about a person and what each of them says. */
export function SourcesTab({ person }: { person: { id: string; name: string } }) {
  const t = useTranslations('research.records');
  const tr = useTranslations('research');
  const format = useFormatter();
  const label = useFactTypeLabel();
  const valueText = useFactValue();
  const { records, isLoading, error } = usePersonRecords(person.id);

  if (error) return <p role="alert" className="text-sm">{tr('failed')}</p>;
  if (isLoading) return <div className="max-w-3xl space-y-3" aria-busy="true"><Skeleton className="h-8 w-48" /><Skeleton className="h-40 w-full" /></div>;

  return (
    <div className="max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">{t('ofPerson', { count: records.length })}</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href={`/research?person=${person.id}`}>{t('searchMore')}</Link></Button>
          <AddRecordButton person={person} />
        </div>
      </div>
      {records.length === 0
        ? <p className="max-w-prose text-sm text-muted-foreground">{t('ofPersonNone')}</p>
        : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {records.map((r) => (
              <li
                key={r.id}
                className="relative px-4 py-3.5 first:rounded-t-lg last:rounded-b-lg hover:bg-muted/40 has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring"
              >
                <h3 className="text-base font-medium text-pretty wrap-anywhere">
                  <Link href={`/research/records/${r.id}`} className="outline-none after:absolute after:inset-0">{r.title}</Link>
                </h3>
                {r.facts.length > 0
                  ? (
                    <dl className="mt-1.5 grid gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
                      {r.facts.slice(0, FACTS_SHOWN).map((f) => (
                        <div key={f.id} className="contents max-sm:block">
                          <dt className="text-muted-foreground max-sm:inline max-sm:after:content-[':_']">{label(f.type)}</dt>
                          <dd className={cn('min-w-0 wrap-break-word max-sm:inline', f.accepted === false && 'text-muted-foreground line-through')}>{valueText(f.type, f.value)}</dd>
                        </div>
                      ))}
                    </dl>
                  )
                  : r.excerpt && <p className="mt-1 line-clamp-2 max-w-prose text-sm wrap-anywhere text-muted-foreground">{r.excerpt}</p>}
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {[
                    r.facts.length > FACTS_SHOWN && t('moreFacts', { count: r.facts.length - FACTS_SHOWN }),
                    r.facts.length === 0 && t('ofPersonNoFacts'),
                    r.url && hostOf(r.url),
                    t('savedOn', { date: formatDay(format, r.createdAt) }),
                  ].filter(Boolean).join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
