/** The two briefs of get_research_brief that are not about one person: a whole family, and a thread without one. */
import { isNull, sql } from 'drizzle-orm';
import { persons, type FamilyDatabase } from '@ancstra/db';
import {
  getInbox, listFactsheetsWithCounts, listThreadsWithCounts, livingPersonsOfFactsheets, type getThread,
} from '@ancstra/research';
import { listSearchAttempts } from '@/lib/research/search-attempts';
import { livingPersonIds, maskPersonsById } from '../privacy';
import { gapsForClaude } from './tree';
import { clip } from './views';

const CAP = { threads: 20, proposals: 20, conflicts: 20, factsheets: 40, hints: 10, gaps: 15, searches: 10 };

/** "What is open?" for a family: the same lists as the app's inbox, plus threads, gaps and the latest searches. */
export async function familyBrief(db: FamilyDatabase, familyName: string) {
  const [inbox, allThreads, gaps, log, people] = await Promise.all([
    getInbox(db, { limit: Number.MAX_SAFE_INTEGER }),
    listThreadsWithCounts(db),
    gapsForClaude(db, undefined, 1),
    listSearchAttempts(db, { limit: CAP.searches * 3 }),
    db.select({
      n: sql<number>`SUM(${persons.ruledOutAt} IS NULL)`,
      unconfirmed: sql<number>`SUM(${persons.unconfirmed} AND ${persons.ruledOutAt} IS NULL)`,
      notOurs: sql<number>`SUM(${persons.ruledOutAt} IS NOT NULL)`,
    })
      .from(persons).where(isNull(persons.deletedAt)).get(),
  ]);
  const of = <T extends (typeof inbox.items)[number]['type']>(type: T) =>
    inbox.items.filter((i): i is Extract<(typeof inbox.items)[number], { type: T }> => i.type === type);
  const openThreads = allThreads.filter((t) => t.status === 'active' || t.status === 'paused');

  const living = await livingPersonIds(db, [
    ...of('conflict').map((c) => c.personId),
    ...of('hint').map((h) => h.personId),
    ...openThreads.flatMap((t) => (t.seedPerson ? [t.seedPerson.id] : [])),
    ...log.items.flatMap((a) => (a.personId ? [a.personId] : [])),
  ]);
  const livingSheets = await livingPersonsOfFactsheets(db, of('factsheet_draft').map((f) => f.entityId));

  const threads = openThreads.filter((t) => !t.seedPerson || !living.has(t.seedPerson.id));
  const conflicts = of('conflict').filter((c) => !living.has(c.personId));
  const hints = of('hint').filter((h) => !living.has(h.personId)).sort((a, b) => b.matchScore - a.matchScore);
  const sheets = of('factsheet_draft').filter((f) => !livingSheets.has(f.entityId));
  const proposals = of('ai_proposal');
  const searches = log.items.filter((a) => !a.personId || !living.has(a.personId)).slice(0, CAP.searches);

  const shownProposals = proposals.slice(0, CAP.proposals);
  const shownConflicts = conflicts.slice(0, CAP.conflicts);
  const shownHints = hints.slice(0, CAP.hints);
  const names = new Map((await maskPersonsById(db, [
    ...shownProposals.flatMap((p) => [p.proposal.person1.id, p.proposal.person2.id]),
    ...shownConflicts.map((c) => c.personId),
    ...shownHints.map((h) => h.personId),
    ...searches.flatMap((a) => (a.personId ? [a.personId] : [])),
  ])).map((p) => [p.id, p]));

  const unconfirmed = Number(people?.unconfirmed ?? 0);
  const notOurs = Number(people?.notOurs ?? 0);
  return {
    subject: {
      kind: 'family' as const, name: familyName, people: Number(people?.n ?? 0),
      // Marked as not yet shown to belong to the family; `gaps` leaves them out.
      ...(unconfirmed > 0 ? { unconfirmed } : {}),
      // Checked and found to belong to another family; not counted in `people`.
      ...(notOurs > 0 ? { notOurs } : {}),
    },
    open_work: {
      threads: threads.slice(0, CAP.threads).map((t) => ({
        id: t.id, title: clip(t.title, 120), status: t.status, updated: t.updatedAt,
        ...(t.seedPerson ? { personId: t.seedPerson.id } : {}),
        ...(t.summary ? { summary: clip(t.summary) } : {}),
        searches: t.searchCount, sources: t.sourceCount, openFactsheets: t.openCount,
      })),
      proposals: shownProposals.map(({ proposal: p }) => ({
        factsheetId: p.factsheetId, relationship: p.relation,
        person1: names.get(p.person1.id) ?? { id: p.person1.id }, person2: names.get(p.person2.id) ?? { id: p.person2.id },
      })),
      conflicts: shownConflicts.map((c) => ({
        person: names.get(c.personId), type: c.factType, values: c.facts.map((f) => ({ factId: f.id, value: clip(f.value, 80) })),
      })),
      factsheets: sheets.slice(0, CAP.factsheets).map((f) => ({
        id: f.entityId, title: clip(f.title, 120), status: f.factsheetStatus, facts: f.factCount, conflicts: f.conflictCount,
        ...(f.threadId ? { threadId: f.threadId } : {}),
      })),
      hints: shownHints.map((h) => ({
        person: names.get(h.personId), source: h.sourceSystem, record: clip(h.recordTitle, 120), url: h.recordUrl, score: Math.round(h.matchScore * 100) / 100,
      })),
    },
    gaps: gaps.slice(0, CAP.gaps),
    searched: searches.map((a) => ({
      source: a.providerLabel ?? a.providerKind, query: clip(a.query), outcome: a.outcome, date: a.searchedAt.toISOString(),
      ...(a.personId ? { personId: a.personId } : {}), ...(a.threadId ? { threadId: a.threadId } : {}),
    })),
    totals: {
      'open_work.threads': threads.length, 'open_work.proposals': proposals.length, 'open_work.conflicts': conflicts.length,
      'open_work.factsheets': sheets.length, 'open_work.hints': hints.length, gaps: gaps.length,
    },
  };
}

/** A thread that was started without a person or factsheet: what it has produced so far. */
export async function threadBrief(db: FamilyDatabase, thread: NonNullable<Awaited<ReturnType<typeof getThread>>>) {
  const [sheets, log] = await Promise.all([
    listFactsheetsWithCounts(db, { threadId: thread.id }),
    listSearchAttempts(db, { threadId: thread.id, limit: 200 }),
  ]);
  const living = await livingPersonsOfFactsheets(db, sheets.map((s) => s.id));
  return {
    subject: { kind: 'thread' as const, id: thread.id, title: clip(thread.title, 120), status: thread.status, summary: clip(thread.summary) },
    open_work: {
      factsheets: sheets
        .filter((s) => (s.status === 'draft' || s.status === 'ready') && !living.has(s.id))
        .map((s) => ({ id: s.id, title: clip(s.title, 120), status: s.status, facts: s.factCount, conflicts: s.conflictCount })),
    },
    searched: log.items.map((a) => ({
      source: a.providerLabel ?? a.providerKind, query: clip(a.query), outcome: a.outcome, date: a.searchedAt.toISOString(),
    })),
    note: 'This thread was not started about a person, so relatives, gaps and not_searched are left out. list_research with thread_id gives its sources.',
  };
}
