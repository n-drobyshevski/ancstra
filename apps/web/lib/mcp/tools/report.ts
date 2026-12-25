import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { factsheets, personNames, persons, researchFacts, researchItems, researchThreadEvents, type FamilyDatabase } from '@ancstra/db';
import {
  getThread,
  listCandidates,
  listFactsheets,
  livingPersonsOfFactsheets,
  loadEvidenceItems,
  reviewFactsheet,
  rootOfItem,
  type Issue,
} from '@ancstra/research';
import { hostOf } from '@ancstra/research/links';
import { parseYear } from '@/lib/research/link-context';
import { listSearchAttempts } from '@/lib/research/search-attempts';
import { McpToolError, openFamily } from '../auth';
import { maskPersonsById } from '../privacy';
import { runTool } from '../tool-kit';
import { notSearchedFor } from './brief';
import { gapsForClaude } from './tree';
import { READ_ONLY, familyArg } from './shared';

/** The report stays at or under this many characters. */
export const REPORT_MAX_CHARS = 30_000;
const SHEETS_CAP = 100;
const SEARCH_CAP = 200;
const NOT_SEARCHED_CAP = 10;
const PLACE_TYPES = new Set(['birth_place', 'death_place', 'marriage_place', 'residence']);
const STATUS_EVENT = { paused: 'thread_paused', resolved: 'thread_resolved', abandoned: 'thread_abandoned' } as const;

export type Reliability = 'high' | 'medium' | 'low';

/**
 * The reliability of a thread's answer, from counts only. `high`: no blocking
 * issue and one primary source or two independent sources; `medium`: no
 * blocking issue and one independent source; `low`: otherwise.
 */
export function reliabilityOf(independentSources: number, primarySources: number, blockingIssues: number): Reliability {
  if (blockingIssues > 0 || independentSources === 0) return 'low';
  return primarySources >= 1 || independentSources >= 2 ? 'high' : 'medium';
}

export const RELIABILITY_RULE =
  'Reliability is worked out from counts, not judged: high = no blocking review issue and either one primary source or two independent sources behind the thread\'s factsheets; medium = no blocking issue and one independent source; low = a blocking issue, or no source. Independent sources count documents: reprints linked with derived_from count once. Candidates that were rejected and dismissed factsheets are left out.';

const oneLine = (text: string | null | undefined, cap = 400) => {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > cap ? `${t.slice(0, cap)}…` : t;
};

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace the full names of living tree people (as written in the tree) by the label. A safety net for free text. */
async function livingNameScrubber(db: FamilyDatabase): Promise<(text: string) => string> {
  const rows = await db
    .select({ given: personNames.givenName, surname: personNames.surname })
    .from(personNames)
    .innerJoin(persons, eq(persons.id, personNames.personId))
    .where(eq(persons.isLiving, true))
    .all();
  const patterns = rows.flatMap((r) => {
    const g = r.given?.trim();
    const s = r.surname?.trim();
    if (!g || !s) return [];
    return [new RegExp(`${escapeRe(g)}\\s+${escapeRe(s)}|${escapeRe(s)}\\s+${escapeRe(g)}`, 'gi')];
  });
  return (text) => patterns.reduce((acc, re) => acc.replace(re, 'Living person'), text);
}

export async function buildReport(db: FamilyDatabase, threadId: string): Promise<string> {
  const thread = await getThread(db, threadId);
  if (!thread) throw new McpToolError(`No research thread ${threadId}.`);
  const scrub = await livingNameScrubber(db);

  const seed = thread.seedPersonId ? (await maskPersonsById(db, [thread.seedPersonId]))[0] : undefined;
  const seedText = seed ? (seed.living ? `Living person (${seed.id})` : `${seed.name} (${seed.id})`) : null;
  const statusEvent = thread.status === 'active'
    ? null
    : await db
        .select({ reason: researchThreadEvents.reason })
        .from(researchThreadEvents)
        .where(and(eq(researchThreadEvents.threadId, thread.id), eq(researchThreadEvents.eventType, STATUS_EVENT[thread.status])))
        .orderBy(desc(researchThreadEvents.occurredAt))
        .limit(1)
        .get();

  // Factsheets of the thread: candidates the thread rejected are reported apart.
  const candidates = await listCandidates(db, thread.id);
  const rejected = candidates.filter((c) => c.status === 'rejected');
  const rejectedIds = new Set(rejected.map((c) => c.factsheetId));
  const allSheets = await listFactsheets(db, { threadId: thread.id, limit: SHEETS_CAP });
  const sheets = allSheets.filter((s) => s.status !== 'dismissed' && !rejectedIds.has(s.id));
  const titleRows = rejected.length
    ? await db.select({ id: factsheets.id, title: factsheets.title }).from(factsheets).where(inArray(factsheets.id, rejected.map((c) => c.factsheetId))).all()
    : [];
  const titleOf = new Map([...allSheets.map((s) => [s.id, s.title] as const), ...titleRows.map((s) => [s.id, s.title] as const)]);
  const living = await livingPersonsOfFactsheets(db, [...new Set([...sheets.map((s) => s.id), ...rejected.map((c) => c.factsheetId)])]);
  const display = (id: string) => (living.has(id) ? `Living person (${living.get(id)![0]})` : titleOf.get(id) ?? id);

  const sheetIds = sheets.filter((s) => !living.has(s.id)).map((s) => s.id);
  const factRows = sheetIds.length
    ? await db.select().from(researchFacts).where(inArray(researchFacts.factsheetId, sheetIds)).orderBy(researchFacts.factType, researchFacts.id).all()
    : [];
  const liveFacts = factRows.filter((f) => f.accepted !== false);
  const itemIds = [...new Set(liveFacts.flatMap((f) => (f.researchItemId ? [f.researchItemId] : [])))];
  const itemRows = itemIds.length ? await db.select({ id: researchItems.id, title: researchItems.title, url: researchItems.url }).from(researchItems).where(inArray(researchItems.id, itemIds)).all() : [];
  const itemById = new Map(itemRows.map((i) => [i.id, i]));
  const evidenceItems = await loadEvidenceItems(db, itemIds);

  // Independent sources: distinct documents among the cited items; primary when any item of the document is.
  const documents = new Map<string, boolean>();
  for (const id of itemIds) {
    const root = rootOfItem(evidenceItems, id);
    documents.set(root, (documents.get(root) ?? false) || evidenceItems.get(id)?.sourceKind === 'primary');
  }
  const independent = documents.size;
  const primary = [...documents.values()].filter(Boolean).length;

  const reviews = new Map<string, { blocking: Issue[]; warnings: Issue[] }>();
  for (const s of sheets) reviews.set(s.id, await reviewFactsheet(db, s.id));
  const blockingCount = [...reviews.values()].reduce((n, r) => n + r.blocking.length, 0);
  const reliability = reliabilityOf(independent, primary, blockingCount);

  const attempts = await listSearchAttempts(db, { threadId: thread.id, limit: SEARCH_CAP });

  // ---- sections
  const out: string[] = [];
  out.push(`# Research report: ${oneLine(thread.title, 200)}`, '');
  out.push('## Question', '', `${oneLine(thread.title, 300)}${seedText ? ` Subject: ${seedText}.` : ''}`, '');

  out.push('## Answer', '');
  out.push(`Thread status: ${thread.status}${statusEvent?.reason ? ` — ${oneLine(statusEvent.reason, 500)}` : ''}.`, '');
  out.push(thread.summary?.trim() ? thread.summary.trim() : 'No summary has been written for this thread yet.', '');
  out.push(`Reliability: **${reliability}** — ${independent} independent source${independent === 1 ? '' : 's'} (${primary} primary), ${blockingCount} blocking issue${blockingCount === 1 ? '' : 's'}. See the rule at the end.`, '');

  out.push('## Evidence', '');
  if (sheets.length === 0) out.push('No factsheets are attached to this thread.', '');
  for (const s of sheets) {
    if (living.has(s.id)) {
      out.push(`### Living person (${living.get(s.id)![0]})`, '', 'Details are withheld.', '');
      continue;
    }
    out.push(`### ${oneLine(s.title, 200)} (${s.status}, ${s.id})`, '');
    const own = liveFacts.filter((f) => f.factsheetId === s.id);
    if (own.length === 0) out.push('No facts recorded.');
    for (const f of own) {
      const item = f.researchItemId ? itemById.get(f.researchItemId) : undefined;
      const from = item ? `${oneLine(item.title, 150)}${item.url ? ` <${item.url}>` : ''}` : 'no source';
      out.push(`- ${f.factType}: ${oneLine(f.factValue, 200)} (${f.confidence})${f.quote ? ` — "${oneLine(f.quote, 300)}"` : ''} — ${from}`);
    }
    out.push('');
  }

  out.push('## Rejected candidates', '');
  if (rejected.length === 0) out.push('None.');
  for (const c of rejected) out.push(`- ${oneLine(display(c.factsheetId), 200)} (${c.factsheetId}), role ${c.role}: ${oneLine(c.reason, 500) || 'no reason recorded'}`);
  out.push('');

  out.push('## Searches without a result', '');
  const empty = attempts.items.filter((a) => a.outcome !== 'found');
  if (empty.length === 0) out.push('None logged.');
  for (const a of empty) {
    const where = a.providerLabel ? `${a.providerKind} (${a.providerLabel})` : a.providerKind;
    out.push(`- ${a.searchedAt.toISOString().slice(0, 10)} ${where}${a.query ? `, "${oneLine(a.query, 150)}"` : ''}: ${a.outcome}${a.notes ? ` — ${oneLine(a.notes, 400)}` : ''}`);
  }
  if (attempts.hasMore) out.push('- (older searches are not listed)');
  out.push('');

  out.push('## Open issues', '');
  const issueLines: string[] = [];
  for (const s of sheets) {
    const r = reviews.get(s.id)!;
    const who = living.has(s.id) ? `Living person (${living.get(s.id)![0]})` : oneLine(s.title, 120);
    for (const i of r.blocking) issueLines.push(`- BLOCKING ${who} [${i.code}]: ${oneLine(i.message, 400)}`);
    for (const i of r.warnings) issueLines.push(`- warning ${who} [${i.code}]: ${oneLine(i.message, 400)}`);
  }
  out.push(...(issueLines.length ? issueLines : ['None.']), '');

  out.push('## Next steps', '');
  const steps: string[] = [];
  if (thread.seedPersonId && seed && !seed.living) {
    for (const g of (await gapsForClaude(db, thread.seedPersonId, 3)).slice(0, 8)) {
      steps.push(`- Gap: ${g.personName} (${g.personId}) — ${g.gapType} (priority ${g.priority})`);
    }
  }
  if (blockingCount > 0) steps.push('- Fix the blocking issues above, then check again with review_factsheet.');
  if (liveFacts.length === 0) steps.push('- Record facts from saved sources and group them with build_factsheet.');
  const places = liveFacts.filter((f) => PLACE_TYPES.has(f.factType)).map((f) => f.factValue);
  const years = liveFacts.filter((f) => f.factType.endsWith('_date')).map((f) => parseYear(f.factValue)).filter((y): y is number => y !== undefined);
  const notSearched = notSearchedFor(
    places,
    years.length ? { from: Math.min(...years), to: Math.max(...years) } : undefined,
    attempts.items.map((a) => ({ kind: a.providerKind, text: `${a.providerLabel ?? ''} ${a.query ?? ''}`.toLowerCase() })),
    [...itemById.values()].map((i) => hostOf(i.url ?? '')).filter(Boolean),
  );
  for (const n of notSearched.slice(0, NOT_SEARCHED_CAP)) steps.push(`- Not yet searched: ${n.name} (${n.region})`);
  if (notSearched.length > NOT_SEARCHED_CAP) steps.push(`- … and ${notSearched.length - NOT_SEARCHED_CAP} more catalogue sources (get_research_links).`);
  out.push(...(steps.length ? steps : ['Nothing further is suggested.']), '');

  const footer = `---\n${RELIABILITY_RULE}\nThis report is generated from saved research without a model: every line comes from a stored record.`;
  let body = scrub(out.join('\n'));
  const room = REPORT_MAX_CHARS - footer.length - 200;
  if (body.length > room) {
    const cut = body.lastIndexOf('\n', room);
    const omitted = body.length - (cut > 0 ? cut : room);
    body = `${body.slice(0, cut > 0 ? cut : room)}\n\n[Report cut: ${omitted} characters omitted to stay under ${REPORT_MAX_CHARS.toLocaleString('en')}. Use get_thread, get_factsheet and get_source for the rest.]\n`;
  }
  return `${body}\n${footer}\n`;
}

export function registerReportTool(server: McpServer) {
  server.registerTool(
    'export_report',
    {
      title: 'Export a research report',
      description:
        `A Markdown report of a research thread, built from what is saved, without a model: the question; the answer (the thread's summary, its status and the reason) with a reliability worked out from counts (independent sources, primary sources, blocking review issues; the rule is in the report's footer); the evidence (each fact with its quote and its source title and URL); rejected candidates with their reasons; searches that found nothing or were inconclusive, with their notes; open issues (blocking issues and warnings from review_factsheet); and next steps (research gaps of the seed person and catalogue sources not yet searched). Living people appear as "Living person (id)". Returns { markdown }, cut at about ${REPORT_MAX_CHARS.toLocaleString('en')} characters with a note when longer. Read-only.`,
      inputSchema: z.object({ family: familyArg, thread_id: z.string().min(1) }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('export_report', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      return { markdown: await buildReport(fam.db, input.thread_id) };
    }),
  );
}
