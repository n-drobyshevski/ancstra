import { useFormatter, useTranslations } from 'next-intl';
import type { RecordEntry } from '@ancstra/research';
import { formatDay } from '@/components/research/shared/dates';
import { Link } from '@/i18n/navigation';
import { hostOf } from '@/lib/research/link-display';

const NAMES = 3;

export function RecordList({ records }: { records: RecordEntry[] }) {
  const t = useTranslations('research.records');
  const tp = useTranslations('research.person');
  const format = useFormatter();
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
      {records.map((r) => {
        const names = r.people.slice(0, NAMES).map((p) => p.name ?? tp('unnamed')).join(', ');
        return (
          <li
            key={r.id}
            className="relative px-4 py-3.5 first:rounded-t-lg last:rounded-b-lg hover:bg-muted/40 has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring"
          >
            <h3 className="text-base font-medium text-pretty wrap-anywhere">
              <Link href={`/research/records/${r.id}`} className="outline-none after:absolute after:inset-0">{r.title}</Link>
            </h3>
            {names && (
              <p className="mt-0.5 text-sm">
                {r.people.length > NAMES ? t('aboutMore', { names, count: r.people.length - NAMES }) : t('about', { names })}
              </p>
            )}
            {r.excerpt && <p className="mt-1 line-clamp-2 max-w-prose text-sm wrap-anywhere text-muted-foreground">{r.excerpt}</p>}
            <p className="mt-1.5 text-xs text-muted-foreground">
              {[r.url && hostOf(r.url), t('facts', { count: r.factCount }), t('savedOn', { date: formatDay(format, r.createdAt) })].filter(Boolean).join(' · ')}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
