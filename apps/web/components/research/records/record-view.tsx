import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import type { RecordFactGroup, RecordView as RecordData } from '@ancstra/research';
import { FactQuote } from '@/components/research/factsheets/fact-quote';
import { formatDay } from '@/components/research/shared/dates';
import { useFactTypeLabel, useFactValue } from '@/components/research/shared/labels';
import { PersonLink, textLink } from '@/components/research/shared/person-link';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { Link } from '@/i18n/navigation';
import { hostOf } from '@/lib/research/link-display';
import { cn } from '@/lib/utils';
import { RecordHeading } from './record-heading';
import { RecordNotes } from './record-notes';
import { RecordPeople } from './record-people';
import { RecordText } from './record-text';
import { AddFactButton, type FactSubjects } from './add-fact';

/** One saved source: its words, what was read from them and whom it is about. */
export function RecordView({ record }: { record: RecordData }) {
  const t = useTranslations('research.records');
  const tp = useTranslations('research.person');
  const format = useFormatter();
  const openSheets = record.groups.flatMap((g) => (g.factsheet && (g.factsheet.status === 'draft' || g.factsheet.status === 'ready') ? [g.factsheet] : []));
  const subjects: FactSubjects = {
    people: record.people.map((p) => ({ id: p.id, name: p.name ?? tp('unnamed') })),
    factsheets: openSheets.map((s) => ({ id: s.id, title: s.title })),
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="space-y-2">
        <Link href="/research/records" className={`${textLink} py-1 text-sm text-muted-foreground`}>{t('all')}</Link>
        <RecordHeading record={record} />
        <p className="text-sm text-muted-foreground">
          {[
            record.url && hostOf(record.url),
            record.locator,
            t('savedOn', { date: formatDay(format, record.createdAt) }),
            record.searchQuery && t('foundBy', { query: record.searchQuery }),
          ].filter(Boolean).join(' · ')}
        </p>
      </header>

      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="space-y-8">
          <RecordText id={record.id} text={record.text} snippet={record.snippet} url={record.url} subjects={subjects} />
          <section aria-labelledby="facts" className="space-y-3">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <h2 id="facts" className="text-lg font-medium">{t('factsTitle')}</h2>
              <AddFactButton recordId={record.id} subjects={subjects} />
            </div>
            {record.groups.length === 0
              ? <p className="max-w-prose text-sm text-muted-foreground">{t(record.text ? 'factsNoneSelect' : 'factsNone')}</p>
              : record.groups.map((g) => <FactGroup key={g.key} group={g} />)}
          </section>
          <RecordNotes id={record.id} notes={record.notes} />
        </div>

        <aside className="space-y-6 max-lg:grid max-lg:gap-6 max-lg:space-y-0 sm:max-lg:grid-cols-2">
          <RecordPeople id={record.id} people={record.people} />
          {record.threads.length > 0 && (
            <Side id="threads" title={t('threads')}>
              {record.threads.map((th) => <li key={th.id}><Link href={`/research/threads/${th.id}`} className={textLink}>{th.title}</Link></li>)}
            </Side>
          )}
          {record.derivedFrom && (
            <Side id="derived" title={t('derivedFrom')}>
              <li><Link href={`/research/records/${record.derivedFrom.id}`} className={textLink}>{record.derivedFrom.title}</Link></li>
            </Side>
          )}
          {record.samePage.length > 0 && (
            <Side id="same" title={t('samePage')}>
              {record.samePage.map((r) => <li key={r.id}><Link href={`/research/records/${r.id}`} className={textLink}>{r.title}</Link></li>)}
            </Side>
          )}
        </aside>
      </div>
    </div>
  );
}

function Side({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="text-sm font-medium">{title}</h2>
      <ul className="space-y-1.5 text-sm wrap-break-word">{children}</ul>
    </section>
  );
}

/** What the record says about one person. */
function FactGroup({ group }: { group: RecordFactGroup }) {
  const t = useTranslations('research.records');
  const tr = useTranslations('research');
  const label = useFactTypeLabel();
  const valueText = useFactValue();
  const { person, factsheet } = group;

  return (
    <div className="rounded-lg border border-border bg-card">
      <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-4 py-2 text-sm font-medium [&_a]:inline-block [&_a]:py-1">
        {person && <PersonLink person={person} />}
        {factsheet && (person
          ? <Link href={`/research/factsheets?fs=${factsheet.id}`} className={`${textLink} font-normal`}>{t('factsheet')}</Link>
          : (
            <>
              <Link href={`/research/factsheets?fs=${factsheet.id}`} className={textLink}>{factsheet.title}</Link>
              <FactsheetStatusLabel status={factsheet.status} />
            </>
          ))}
        {!person && !factsheet && t('aboutNobody')}
      </h3>
      <dl className="divide-y divide-border">
        {group.facts.map((f) => (
          <div key={f.id} className="gap-x-4 px-4 py-2.5 sm:grid sm:grid-cols-[9rem_minmax(0,1fr)]">
            <dt className="text-sm text-muted-foreground">{label(f.type)}</dt>
            <dd className="space-y-1">
              <p className={cn('text-sm font-medium wrap-break-word', f.accepted === false && 'font-normal text-muted-foreground line-through')}>
                {f.relative ? <PersonLink person={f.relative} /> : valueText(f.type, f.value)}
              </p>
              <FactQuote quote={f.quote} />
              <p className="text-xs text-foreground/70">
                {tr(`confidence.${f.confidence}`)}{f.accepted === false && ` · ${t('setAside')}`}
              </p>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
