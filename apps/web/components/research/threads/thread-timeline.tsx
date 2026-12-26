'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ThreadFeedEvent } from '@ancstra/research';
import { getProviderConfig } from '@/components/research/provider-badge';
import { formatDay } from '@/components/research/shared/dates';
import { PersonLink, textLink } from '@/components/research/shared/person-link';
import { SourceLink } from '@/components/research/shared/source-link';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Link } from '@/i18n/navigation';

interface Page {
  events: ThreadFeedEvent[];
  nextCursor: string | null;
}

/** How many same-kind events in a row are listed before the rest fold away. */
const SHOWN = 3;

interface ThreadTimelineProps {
  threadId: string;
  /** The person the thread is about; not named again on every event. */
  seedPersonId: string | null;
  first: Page;
}

export function ThreadTimeline({ threadId, seedPersonId, first }: ThreadTimelineProps) {
  const t = useTranslations('research.threads.timeline');
  const format = useFormatter();
  const { pending, run } = useAction();
  // Everything read so far. The first page comes fresh from the server after
  // each change and wins over the copy kept here.
  const [read, setRead] = useState<Page | null>(null);
  const events = [...new Map([...first.events, ...(read?.events ?? [])].map((e) => [e.id, e] as const).reverse()).values()].reverse()
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  const cursor = read ? read.nextCursor : first.nextCursor;

  const older = () => run(async () => {
    const res = await fetch(`/api/research/threads/${threadId}/events?limit=50&cursor=${encodeURIComponent(cursor!)}`);
    if (!res.ok) throw new Error('timeline');
    const page = (await res.json()) as Page;
    setRead({ events: [...events, ...page.events], nextCursor: page.nextCursor });
  }, { refresh: false });

  return (
    <section aria-labelledby="timeline" className="space-y-4">
      <h2 id="timeline" className="text-lg font-medium">{t('title')}</h2>
      <NoteForm threadId={threadId} />
      {events.length === 0 && <p className="text-sm text-muted-foreground">{t('none')}</p>}
      {groupByDay(events).map(({ day, runs }) => (
        <div key={day} className="gap-4 sm:grid sm:grid-cols-[7rem_1fr]">
          <h3 className="mb-1.5 text-xs leading-5 text-muted-foreground">{formatDay(format, day)}</h3>
          <ul className="space-y-3">
            {runs.map((group) => <EventGroup key={group[0]!.id} events={group} seedPersonId={seedPersonId} />)}
          </ul>
        </div>
      ))}
      {cursor && <Button variant="outline" disabled={pending} onClick={older}>{t(pending ? 'loading' : 'older')}</Button>}
    </section>
  );
}

function NoteForm({ threadId }: { threadId: string }) {
  const t = useTranslations('research.threads.timeline');
  const { pending, run } = useAction();
  const [note, setNote] = useState('');
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (note.trim()) run(() => send(`/api/research/threads/${threadId}/events`, { note: note.trim() }), { onDone: () => setNote('') });
      }}
    >
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} aria-label={t('noteLabel')} placeholder={t('notePlaceholder')} rows={2} />
      <Button type="submit" variant="outline" disabled={!note.trim() || pending}>{t('addNote')}</Button>
    </form>
  );
}

function EventGroup({ events, seedPersonId }: { events: ThreadFeedEvent[]; seedPersonId: string | null }) {
  const t = useTranslations('research.threads');
  const [all, setAll] = useState(false);
  const { type, byAssistant } = events[0]!;
  const shown = all ? events : events.slice(0, SHOWN);
  const hidden = events.length - shown.length;
  const label = t.has(`event.${type}`) ? t(`event.${type}`) : t('event.unknown');
  return (
    <li className="text-sm">
      <p>
        <span className="font-medium">{label}</span>
        {byAssistant && <span className="text-muted-foreground"> {t('timeline.byAssistant')}</span>}
      </p>
      <ul className="space-y-1">
        {shown.map((e) => (
          <li key={e.id} className="max-w-prose wrap-break-word"><EventDetail event={e} seedPersonId={seedPersonId} /></li>
        ))}
      </ul>
      {hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className={`${textLink} min-h-6 text-muted-foreground`}>
          {t('timeline.more', { count: hidden })}
        </button>
      )}
    </li>
  );
}

function EventDetail({ event, seedPersonId }: { event: ThreadFeedEvent; seedPersonId: string | null }) {
  const to = useTranslations('research.searchOutcome');
  const tp = useTranslations('research.person');
  const tr = useTranslations('research.relation');
  const { factsheet, person, relation, source, search, note } = event;
  return (
    <>
      {factsheet && <span className="block"><Link href={`/research/factsheets?fs=${factsheet.id}`} className={textLink}>{factsheet.title}</Link></span>}
      {source && <span className="block"><SourceLink title={source.title} url={source.url} /></span>}
      {relation && (
        <span className="block">
          {tr.rich(relation.relation, { one: () => <PersonLink person={relation.person1} />, two: () => <PersonLink person={relation.person2} /> })}
        </span>
      )}
      {person && !relation && person.id !== seedPersonId && <span className="block"><Link href={`/persons/${person.id}`} className={textLink}>{person.name ?? tp('unnamed')}</Link></span>}
      {search && (
        <span className="block">
          {[search.providerLabel ?? getProviderConfig(search.providerKind).label, search.query, to(search.outcome)].filter(Boolean).join(', ')}
        </span>
      )}
      {note && <span className="block whitespace-pre-line text-foreground/80">{note}</span>}
    </>
  );
}

/** Newest day first; inside a day, neighbours of one kind by one author share a heading. */
function groupByDay(events: ThreadFeedEvent[]): { day: string; runs: ThreadFeedEvent[][] }[] {
  const days: { day: string; runs: ThreadFeedEvent[][] }[] = [];
  for (const event of events) {
    const day = event.occurredAt.slice(0, 10);
    let group = days.at(-1);
    if (group?.day !== day) days.push((group = { day, runs: [] }));
    const last = group.runs.at(-1);
    if (last && last[0]!.type === event.type && last[0]!.byAssistant === event.byAssistant) last.push(event);
    else group.runs.push([event]);
  }
  return days;
}
