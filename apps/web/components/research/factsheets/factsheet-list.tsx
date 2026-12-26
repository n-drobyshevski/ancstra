'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { FactsheetEntry } from '@ancstra/research';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { useDismissFactsheets } from './use-dismiss';

const FILTERS = ['open', 'inTree', 'dismissed', 'all'] as const;
type Filter = (typeof FILTERS)[number];

const isOpen = (status: FactsheetEntry['status']) => status === 'draft' || status === 'ready';
const filterOf = (status: FactsheetEntry['status']): Filter => {
  if (isOpen(status)) return 'open';
  return status === 'dismissed' ? 'dismissed' : 'inTree';
};

interface FactsheetListProps {
  entries: FactsheetEntry[];
  /** The factsheet shown next to the list. */
  shownId: string | null;
  /** False when it is only the default: a phone shows the list alone then. */
  chosen: boolean;
}

export function FactsheetList({ entries, shownId, chosen }: FactsheetListProps) {
  const t = useTranslations('factsheet.list');
  const tr = useTranslations('research');
  const locale = useLocale();
  const { pending, run } = useAction();
  const { dismiss } = useDismissFactsheets(run);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(() => {
    const shown = entries.find((e) => e.id === shownId);
    return shown ? filterOf(shown.status) : 'open';
  });
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);

  const needle = query.trim().toLocaleLowerCase(locale);
  const inFilter = (e: FactsheetEntry, f: Filter) => f === 'all' || filterOf(e.status) === f;
  const visible = entries.filter((e) => inFilter(e, filter) && e.title.toLocaleLowerCase(locale).includes(needle));
  const toggle = (id: string) => setPicked((old) => {
    const next = new Set(old);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <div className="space-y-3">
      <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('search')} placeholder={t('search')} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select value={filter} onValueChange={(v) => { setFilter(v as Filter); setPicked(null); }}>
          <SelectTrigger aria-label={t('filterLabel')}><SelectValue /></SelectTrigger>
          <SelectContent>
            {FILTERS.map((f) => (
              <SelectItem key={f} value={f}>{t(f)} ({entries.filter((e) => inFilter(e, f)).length})</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filter === 'open' && visible.length > 1 && picked === null && (
          <Button variant="ghost" onClick={() => setPicked(new Set())}>{t('select')}</Button>
        )}
        {picked && (
          <div className="flex gap-1">
            <Button
              variant="outline"
              disabled={picked.size === 0 || pending}
              onClick={() => dismiss([...picked], () => setPicked(null))}
            >
              {t('dismissMany', { count: picked.size })}
            </Button>
            <Button variant="ghost" onClick={() => setPicked(null)}>{tr('cancel')}</Button>
          </div>
        )}
      </div>
      {visible.length === 0
        ? <p className="py-3 text-sm text-muted-foreground">{needle ? t('noMatch', { query: query.trim() }) : t('none')}</p>
        : (
          <ul aria-label={t('label')} className="divide-y divide-border rounded-lg border border-border bg-card">
            {visible.map((e) => (
              <li
                key={e.id}
                className={cn(
                  'relative flex gap-3 px-3 py-2.5 first:rounded-t-lg last:rounded-b-lg hover:bg-muted/40',
                  'has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring',
                  e.id === shownId && (chosen ? 'bg-muted' : 'md:bg-muted'),
                )}
              >
                {picked && (
                  <Checkbox
                    checked={picked.has(e.id)}
                    onCheckedChange={() => toggle(e.id)}
                    aria-label={t('selectOne', { title: e.title })}
                    className="mt-0.5 after:absolute after:inset-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    {picked
                      ? <span className="min-w-0 text-sm font-medium wrap-break-word">{e.title}</span>
                      : (
                        <Link
                          href={`/research/factsheets?fs=${e.id}`}
                          aria-current={e.id === shownId ? 'page' : undefined}
                          className="min-w-0 text-sm font-medium wrap-break-word outline-none after:absolute after:inset-0"
                        >
                          {e.title}
                        </Link>
                      )}
                    {(e.status === 'ready' || (filter === 'all' && e.status !== 'draft')) && <FactsheetStatusLabel status={e.status} />}
                  </div>
                  <p className="mt-0.5 text-xs text-foreground/70">
                    {t('facts', { count: e.factCount })}
                    {isOpen(e.status) && e.conflictCount > 0 && (
                      <> · <span className="text-status-warning-text">{t('conflicts', { count: e.conflictCount })}</span></>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
