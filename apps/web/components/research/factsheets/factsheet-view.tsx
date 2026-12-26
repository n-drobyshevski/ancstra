import { useFormatter, useTranslations } from 'next-intl';
import { FACT_TYPES } from '@ancstra/db';
import type { FactsheetView as Sheet } from '@ancstra/research';
import { formatDay } from '@/components/research/shared/dates';
import { PersonLink, textLink } from '@/components/research/shared/person-link';
import { Link } from '@/i18n/navigation';
import { CheckNotes } from './check-notes';
import { FactsheetFacts } from './factsheet-facts';
import { FactsheetHeading } from './factsheet-heading';
import { FactsheetLinks } from './factsheet-links';
import { FactsheetNotes } from './factsheet-notes';
import { FactsheetProposal } from './factsheet-proposal';

interface FactsheetViewProps {
  sheet: Sheet;
  /** Open factsheets this one can be linked to. */
  options: Array<{ id: string; title: string }>;
}

export function FactsheetView({ sheet, options }: FactsheetViewProps) {
  const t = useTranslations('factsheet');
  const format = useFormatter();
  const types = [...FACT_TYPES, ...new Set(sheet.facts.map((f) => f.type))];
  const groups = [...new Set<string>(types)]
    .map((type) => ({ type, facts: sheet.facts.filter((f) => f.type === type) }))
    .filter((g) => g.facts.length > 0);
  const general = sheet.checks.filter((c) => !c.factId && !c.linkId && c.code !== 'unresolved_conflict');
  const open = sheet.status === 'draft' || sheet.status === 'ready';
  const notReady = sheet.conflicts.length > 0 ? 'conflicts' : null;
  const blocked = open ? (sheet.facts.length === 0 ? 'noFacts' : notReady) : null;

  return (
    <article className="max-w-3xl space-y-8">
      <header className="space-y-2">
        <Link href="/research/factsheets" className={`${textLink} py-1 text-sm text-muted-foreground md:hidden`}>{t('title')}</Link>
        <FactsheetHeading
          sheet={{
            id: sheet.id, title: sheet.title, status: sheet.status, cluster: sheet.cluster, treeCluster: sheet.treeCluster,
            relatives: sheet.relatives, linkProblems: sheet.linkProblems,
            blocked, isProposal: sheet.proposal !== null,
          }}
        />
        <p className="text-sm text-muted-foreground">
          {sheet.person && (
            <>{t.rich('asPerson', { person: () => <PersonLink person={sheet.person!} /> })}<span aria-hidden> · </span></>
          )}
          {sheet.thread && (
            <>
              {t.rich('fromThread', {
                thread: () => <Link href={`/research/threads/${sheet.thread!.id}`} className={`${textLink} text-foreground`}>{sheet.thread!.title}</Link>,
              })}
              <span aria-hidden> · </span>
            </>
          )}
          {t('updated', { date: formatDay(format, sheet.updatedAt) })}
        </p>
      </header>

      {sheet.proposal && open
        ? <FactsheetProposal proposal={sheet.proposal} />
        : (
          <>
            {general.length > 0 && (
              <section aria-labelledby="checks" className="space-y-1">
                <h2 id="checks" className="text-sm font-medium">{t('checks.title')}</h2>
                <CheckNotes checks={general} className="text-sm" />
              </section>
            )}
            <FactsheetFacts sheet={{ id: sheet.id, status: sheet.status, conflicts: sheet.conflicts }} groups={groups} checks={sheet.checks} />
            <FactsheetLinks
              sheet={{ id: sheet.id, title: sheet.title, status: sheet.status, links: sheet.links, suggestions: sheet.suggestions }}
              checks={sheet.checks}
              options={options}
            />
            <FactsheetNotes factsheetId={sheet.id} notes={sheet.notes} />
          </>
        )}
    </article>
  );
}
