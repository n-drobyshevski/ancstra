import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ThreadFeedEvent, ThreadOverview } from '@ancstra/research';
import { getProviderConfig } from '@/components/research/provider-badge';
import { formatDay } from '@/components/research/shared/dates';
import { PersonLink, textLink } from '@/components/research/shared/person-link';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { Link } from '@/i18n/navigation';
import { ThreadFindings } from './thread-findings';
import { ThreadHeading } from './thread-heading';
import { ThreadTimeline } from './thread-timeline';

interface ThreadViewProps {
  thread: ThreadOverview;
  timeline: { events: ThreadFeedEvent[]; nextCursor: string | null };
}

export function ThreadView({ thread, timeline }: ThreadViewProps) {
  const t = useTranslations('research.threads');
  const tr = useTranslations('research');
  const format = useFormatter();
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="space-y-2">
        <Link href="/research/threads" className={`${textLink} py-1 text-sm text-muted-foreground`}>{t('back')}</Link>
        <ThreadHeading thread={thread} />
        <p className="text-sm text-muted-foreground">
          {thread.seedPerson && (
            <>
              {t.rich('aboutPerson', { person: () => <PersonLink person={thread.seedPerson!} /> })}
              <span aria-hidden> · </span>
            </>
          )}
          {t('started', { date: formatDay(format, thread.createdAt) })}
        </p>
      </header>

      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
        {/* On a phone the side column comes between the findings and the log. */}
        <div className="contents lg:block lg:space-y-8">
          <ThreadFindings threadId={thread.id} summary={thread.summary} />
          <div className="order-1 space-y-8">
            {thread.candidates.length > 0 && (
              <Section id="candidates" title={t('candidates.title')}>
                <ul className="divide-y divide-border border-y border-border">
                  {thread.candidates.map((c) => (
                    <li key={`${c.factsheetId}:${c.role}`} className="py-2.5 text-sm">
                      <Link href={`/research/factsheets?fs=${c.factsheetId}`} className={`${textLink} font-medium`}>{c.title}</Link>
                      <span className="block text-xs text-muted-foreground">
                        {tr(`candidateRole.${c.role}`)} · {tr(`candidateStatus.${c.status}`)}
                      </span>
                      {c.reason && <span className="mt-1 block max-w-prose">{c.reason}</span>}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            <Section id="searches" title={t('searches.title')}>
              {thread.searches.length === 0
                ? <Nothing>{t('searches.none')}</Nothing>
                : (
                  <ul className="divide-y divide-border border-y border-border">
                    {thread.searches.map((s) => {
                      const where = s.providerLabel ?? getProviderConfig(s.providerKind).label;
                      return (
                        <li key={s.id} className="py-2.5 text-sm">
                          <span className="block font-medium wrap-break-word">{s.query || where}</span>
                          <span className="block text-xs text-muted-foreground">
                            {[s.query && where, tr(`searchOutcome.${s.outcome}`), formatDay(format, s.searchedAt)].filter(Boolean).join(' · ')}
                          </span>
                          {s.notes && <span className="mt-1 block max-w-prose whitespace-pre-line">{s.notes}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
            </Section>
            <ThreadTimeline threadId={thread.id} seedPersonId={thread.seedPerson?.id ?? null} first={timeline} />
          </div>
        </div>

        <aside className="space-y-6 max-lg:grid max-lg:gap-6 max-lg:space-y-0 sm:max-lg:grid-cols-3">
          <Section id="decide" title={t('decide.title')} small>
            {thread.openCount > 0
              ? <Link href={`/inbox?threadId=${thread.id}`} className={`${textLink} py-1 text-sm`}>{t('decide.link', { count: thread.openCount })}</Link>
              : <Nothing>{t('decide.none')}</Nothing>}
          </Section>
          <Section id="sheets" title={t('factsheets.title')} small>
            {thread.factsheets.length === 0
              ? <Nothing>{t('factsheets.none')}</Nothing>
              : (
                <ul className="space-y-1.5 text-sm">
                  {thread.factsheets.map((f) => (
                    <li key={f.id}>
                      <Link href={`/research/factsheets?fs=${f.id}`} className={textLink}>{f.title}</Link>{' '}
                      {f.status !== 'draft' && <FactsheetStatusLabel status={f.status} />}
                    </li>
                  ))}
                </ul>
              )}
          </Section>
          <Section id="people" title={t('people.title')} small>
            {thread.people.length === 0
              ? <Nothing>{t('people.none')}</Nothing>
              : <ul className="space-y-1.5 text-sm">{thread.people.map((p) => <li key={p.id}><PersonLink person={p} /></li>)}</ul>}
          </Section>
        </aside>
      </div>
    </div>
  );
}

function Section({ id, title, small, children }: { id: string; title: string; small?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className={small ? 'text-sm font-medium' : 'text-lg font-medium'}>{title}</h2>
      {children}
    </section>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
