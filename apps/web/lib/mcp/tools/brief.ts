import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import {
  factsheets, personNames, researchFacts, researchThreads, sourceCitations, sources, type FamilyDatabase,
} from '@ancstra/db';
import {
  analyzeFactsheet, getFactsheet, getThread, getThreadsForPerson, listFactsheets, listResearchItems,
} from '@ancstra/research';
import {
  RESEARCH_LINKS, hostOf, linkHost, linkRelevance, regionsForPlaces, type ResearchLink,
} from '@ancstra/research/links';
import { assemblePersonDetail } from '@/lib/queries';
import { parseYear } from '@/lib/research/link-context';
import { listSearchAttempts } from '@/lib/research/search-attempts';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { assertPersons } from './research';
import { gapsForClaude } from './tree';
import { READ_ONLY, familyArg } from './shared';
import { searchLogView } from './views';

/** The brief's whole JSON stays at or under this many characters. */
export const BRIEF_MAX_CHARS = 12_000;
const NOT_SEARCHED_CAP = 15;
const SEARCH_LOG_FETCH = 200;
const TEXT_CAP = 200;
const SOURCES_PER_EVENT = 5;
const FACTS_FETCH = 100;
const PLACE_FACT_TYPES = new Set(['birth_place', 'death_place', 'marriage_place', 'residence']);

function clip(text: string | null | undefined, cap = TEXT_CAP): string | null {
  if (!text) return null;
  return text.length > cap ? `${text.slice(0, cap)}…` : text;
}

function join(...parts: Array<string | null | undefined>): string | null {
  const text = parts.filter(Boolean).join(', ');
  return text || null;
}

// ----------------------------------------------------------------- person

async function personBrief(db: FamilyDatabase, personId: string, via: { threadId?: string }) {
  const person = await assemblePersonDetail(db, personId);
  if (!person) throw new McpToolError(`No person ${personId}.`);

  const eventIds = person.events.map((e) => e.id);
  const primaryName = await db
    .select({ id: personNames.id })
    .from(personNames)
    .where(and(eq(personNames.personId, personId), eq(personNames.isPrimary, true)))
    .get();
  const citationFilter = [
    inArray(sourceCitations.eventId, eventIds.length ? eventIds : ['']),
    and(eq(sourceCitations.personId, personId), isNull(sourceCitations.eventId), isNull(sourceCitations.personNameId)),
  ];
  if (primaryName) citationFilter.push(eq(sourceCitations.personNameId, primaryName.id));
  const citations = await db
    .select({
      id: sourceCitations.id,
      sourceId: sourceCitations.sourceId,
      title: sources.title,
      eventId: sourceCitations.eventId,
      personNameId: sourceCitations.personNameId,
    })
    .from(sourceCitations)
    .innerJoin(sources, eq(sources.id, sourceCitations.sourceId))
    .where(or(...citationFilter))
    .orderBy(sourceCitations.createdAt, sourceCitations.id)
    .all();
  const view = (c: (typeof citations)[number]) => ({ id: c.sourceId, title: clip(c.title, 120), citationId: c.id });
  const citedFor = (pick: (c: (typeof citations)[number]) => boolean) =>
    citations.filter(pick).slice(0, SOURCES_PER_EVENT).map(view);
  const withSources = <T extends object>(item: T, list: ReturnType<typeof view>[]) =>
    ({ ...item, sources: list, ...(list.length === 0 ? { unsourced: true } : {}) });

  const nameSources = primaryName ? citedFor((c) => c.personNameId === primaryName.id) : [];
  const sexSources = citedFor((c) => !c.eventId && !c.personNameId);
  const events = person.events.map((e) =>
    withSources(
      { id: e.id, type: e.eventType, date: e.dateOriginal, place: clip(e.placeText), description: clip(e.description) },
      citedFor((c) => c.eventId === e.id),
    ));

  // Research facts about the person that are not part of a promoted factsheet or rejected.
  const factRows = await db
    .select({
      id: researchFacts.id,
      type: researchFacts.factType,
      value: researchFacts.factValue,
      confidence: researchFacts.confidence,
      sourceId: researchFacts.researchItemId,
      factsheetId: researchFacts.factsheetId,
      factsheetStatus: factsheets.status,
      accepted: researchFacts.accepted,
    })
    .from(researchFacts)
    .leftJoin(factsheets, eq(factsheets.id, researchFacts.factsheetId))
    .where(eq(researchFacts.personId, personId))
    .orderBy(researchFacts.createdAt, researchFacts.id)
    .limit(FACTS_FETCH)
    .all();
  const openFacts = factRows.filter((f) => f.accepted !== false && f.factsheetStatus !== 'promoted');
  const facts = openFacts.map((f) => ({
    id: f.id, type: f.type, value: clip(f.value), confidence: f.confidence, sourceId: f.sourceId, factsheetId: f.factsheetId,
  }));

  const rel = (relationship: string, p: (typeof person.parents)[number]) =>
    p.isLiving
      ? { id: p.id, relationship, living: true as const }
      : {
          id: p.id, relationship, name: [p.givenName, p.surname].filter(Boolean).join(' '),
          birth: p.birthDate ?? null, death: p.deathDate ?? null,
        };
  const relatives = [
    ...person.parents.map((p) => rel('parent', p)),
    ...person.spouses.map((p) => rel('spouse', p)),
    ...person.children.map((p) => rel('child', p)),
    ...person.siblings.map((p) => rel('sibling', p)),
  ];

  const gaps = await gapsForClaude(db, personId, 5);

  // Open work: threads that touch or were started for the person (plus the one asked about), unpromoted factsheets, conflicts.
  const touching = await getThreadsForPerson(db, personId);
  const seeded = await db.select({ id: researchThreads.id }).from(researchThreads).where(eq(researchThreads.seedPersonId, personId)).all();
  const threadIds = [...new Set([...touching.map((t) => t.id), ...seeded.map((t) => t.id), ...(via.threadId ? [via.threadId] : [])])];
  const threadRows = threadIds.length
    ? await db.select().from(researchThreads).where(inArray(researchThreads.id, threadIds)).orderBy(desc(researchThreads.updatedAt)).all()
    : [];
  const threads = threadRows
    .filter((t) => t.id === via.threadId || t.status === 'active' || t.status === 'paused')
    .map((t) => ({ id: t.id, title: clip(t.title, 120), status: t.status, updated: t.updatedAt }));

  const sheetRows = [
    ...(await listFactsheets(db, { personId })),
    ...(via.threadId ? await listFactsheets(db, { threadId: via.threadId }) : []),
  ];
  const open = new Map(sheetRows.filter((f) => f.status === 'draft' || f.status === 'ready').map((f) => [f.id, f]));
  const conflicts = await conflictsOf(db, [...open.keys()]);

  const log = await listSearchAttempts(db, { personId, limit: SEARCH_LOG_FETCH });
  const searched = searchLogView(log).items.map((a) => ({
    source: a.source, query: clip(a.query), outcome: a.outcome, date: a.date,
  }));

  const items = await listResearchItems(db, { personId, limit: SEARCH_LOG_FETCH });
  const years = person.events.map((e) => parseYear(e.dateOriginal)).filter((y): y is number => y !== undefined);
  const notSearched = notSearchedFor(
    [...person.events.map((e) => e.placeText), ...openFacts.filter((f) => PLACE_FACT_TYPES.has(f.type)).map((f) => f.value)],
    years.length ? { from: Math.min(...years), to: Math.max(...years) } : undefined,
    log.items.map((a) => ({ kind: a.providerKind, text: `${a.providerLabel ?? ''} ${a.query ?? ''}`.toLowerCase() })),
    items.map((i) => hostOf(i.url)).filter(Boolean),
  );

  return {
    subject: {
      id: person.id,
      name: [person.prefix, person.givenName, person.surname, person.suffix].filter(Boolean).join(' '),
      sex: person.sex,
      birth: join(person.birthDate, person.birthPlace),
      death: join(person.deathDate, person.deathPlace),
    },
    known: {
      fields: [
        withSources({ field: 'name', value: [person.givenName, person.surname].filter(Boolean).join(' ') }, nameSources),
        withSources({ field: 'sex', value: person.sex }, sexSources),
      ],
      events,
      facts,
    },
    relatives,
    gaps,
    open_work: {
      threads,
      factsheets: [...open.values()].map((f) => ({ id: f.id, title: clip(f.title, 120), status: f.status })),
      conflicts,
    },
    searched,
    not_searched: notSearched.slice(0, NOT_SEARCHED_CAP),
    totals: { not_searched: notSearched.length },
  };
}

/** Unresolved conflicts of the given factsheets, by the same rules as get_factsheet. */
async function conflictsOf(db: FamilyDatabase, factsheetIds: string[]) {
  const out: Array<{ factsheetId: string; type: string; values: string[] }> = [];
  for (const id of factsheetIds) {
    const { conflicts } = await analyzeFactsheet(db, id);
    for (const c of conflicts) {
      out.push({ factsheetId: id, type: c.factType, values: [...new Set(c.facts.map((f) => clip(f.factValue) ?? ''))] });
    }
  }
  return out;
}

/**
 * Catalogue entries relevant to the person's places and years that no search
 * log entry or saved page already covers: by provider kind equal to the
 * entry's id, by the entry's host, id or name in a log entry's label or
 * query, or by the host of a saved page.
 */
export function notSearchedFor(
  places: Array<string | null | undefined>,
  years: { from: number; to: number } | undefined,
  log: Array<{ kind: string; text: string }>,
  itemHosts: string[],
) {
  const regions = regionsForPlaces(places);
  const covered = (l: ResearchLink) => {
    const host = linkHost(l);
    const name = l.name.toLowerCase();
    if (log.some((a) => a.kind === l.id)) return true;
    if (log.some((a) => (host && a.text.includes(host)) || (name.length >= 4 && a.text.includes(name)) || (l.id.length >= 5 && /^[a-z]+$/.test(l.id) && a.text.includes(l.id)))) return true;
    return !!host && itemHosts.some((h) => h === host || h.endsWith(`.${host}`) || host.endsWith(`.${h}`));
  };
  const rank = (l: ResearchLink) => (l.region === 'global' ? regions.length : regions.indexOf(l.region));
  return RESEARCH_LINKS
    .flatMap((l) => {
      const why = linkRelevance(l, regions, years);
      return why && !covered(l) ? [{ link: l, why }] : [];
    })
    .sort((a, b) => rank(a.link) - rank(b.link))
    .map(({ link, why }) => ({ id: link.id, name: link.name, region: link.region, why }));
}

// -------------------------------------------------------------- factsheet

async function factsheetBrief(db: FamilyDatabase, factsheetId: string) {
  const sheet = await getFactsheet(db, factsheetId);
  if (!sheet) throw new McpToolError(`No factsheet ${factsheetId}.`);
  const conflicts = sheet.status === 'draft' || sheet.status === 'ready' ? await conflictsOf(db, [sheet.id]) : [];
  const thread = sheet.createdThreadId ? await getThread(db, sheet.createdThreadId) : null;
  return {
    subject: {
      kind: 'factsheet' as const, id: sheet.id, title: clip(sheet.title, 120), status: sheet.status, entityType: sheet.entityType, notes: clip(sheet.notes),
    },
    known: {
      facts: sheet.facts.map((f) => ({
        id: f.id, type: f.factType, value: clip(f.factValue), confidence: f.confidence, accepted: f.accepted, sourceId: f.researchItemId,
      })),
      links: sheet.links.map((l) => ({ id: l.id, from: l.fromFactsheetId, to: l.toFactsheetId, relationship: l.relationshipType })),
    },
    open_work: {
      threads: thread && (thread.status === 'active' || thread.status === 'paused')
        ? [{ id: thread.id, title: clip(thread.title, 120), status: thread.status, updated: thread.updatedAt }]
        : [],
      conflicts,
    },
    note: 'This factsheet is not promoted to a person, so there is no tree person to brief: relatives, gaps, searched and not_searched are left out. Its facts, links and conflicts are shown instead.',
  };
}

// -------------------------------------------------------------- size cap

type Brief = Record<string, unknown> & { counts?: unknown; truncated?: unknown; totals?: unknown };

/** Sections cut first-to-last when the brief is too long: [path, smallest size kept]. */
const CUT_ORDER: Array<[string, number]> = [
  ['not_searched', 0],
  ['searched', 3],
  ['known.facts', 0],
  ['searched', 0],
  ['gaps', 0],
  ['open_work.factsheets', 0],
  ['open_work.threads', 0],
  ['open_work.conflicts', 0],
  ['relatives', 0],
  ['known.events', 0],
  ['known.links', 0],
];

function sectionAt(brief: Brief, path: string): unknown[] | undefined {
  const [head, tail] = path.split('.');
  const top = brief[head] as Record<string, unknown> | unknown[] | undefined;
  const value = tail ? (top as Record<string, unknown> | undefined)?.[tail] : top;
  return Array.isArray(value) ? value : undefined;
}

/** Counts per section before any cutting; kept whole even when the lists are cut. */
function countsOf(brief: Brief) {
  const counts: Record<string, number> = {};
  for (const [path] of CUT_ORDER) {
    const list = sectionAt(brief, path);
    if (list && !(path in counts)) counts[path] = list.length;
  }
  return counts;
}

/** Cut the lowest-priority lists until the JSON fits; record what was cut. Never touches `subject`. */
export function fitBrief(brief: Brief, maxChars = BRIEF_MAX_CHARS): Brief {
  const totals = { ...countsOf(brief), ...(brief.totals as Record<string, number> | undefined) };
  delete brief.totals;
  brief.counts = totals;
  const size = () => JSON.stringify(brief).length;
  const note = () => {
    const cut = Object.entries(totals).flatMap(([section, total]) => {
      const kept = sectionAt(brief, section)?.length ?? total;
      return kept < total ? [{ section, kept, total }] : [];
    });
    if (cut.length) brief.truncated = cut;
    else delete brief.truncated;
  };
  for (const [path, floor] of CUT_ORDER) {
    const list = sectionAt(brief, path);
    if (!list) continue;
    note();
    while (size() > maxChars && list.length > floor) {
      list.pop();
      note();
    }
    if (size() <= maxChars) break;
  }
  note();
  return brief;
}

// ------------------------------------------------------------------- tool

export function registerBriefTool(server: McpServer) {
  server.registerTool(
    'get_research_brief',
    {
      title: 'Research brief',
      description:
        `Call this at the start of any research question about a person. One call replaces separate get_person, list_research, find_research_gaps and get_research_links calls for orientation. Give exactly one of person_id, thread_id (resolves to the thread's seed person and lists the thread as open work) or factsheet_id (resolves to the promoted person; an unpromoted factsheet gets a brief of its own facts, links and conflicts, without the person sections). Returns data only, in priority order: subject; known (name, sex and events, each with the sources cited for it or unsourced: true, plus research facts not yet promoted); relatives (living ones as an id and relationship only); gaps; open_work (open threads, unpromoted factsheets, unresolved conflicts); searched (the search log, newest first); not_searched (catalogue sources for the person's region and period with no matching search or saved page; at most ${NOT_SEARCHED_CAP}; get URLs with get_research_links). The JSON is capped at about ${BRIEF_MAX_CHARS.toLocaleString('en')} characters: when longer, the lowest-priority lists are cut first (not_searched, older searched entries, unpromoted facts, …), "counts" keeps the totals and "truncated" lists each cut section with kept and total; use get_person, get_source or list_research for the rest. A person who may be living is refused.`,
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().min(1).optional(),
        thread_id: z.string().min(1).optional(),
        factsheet_id: z.string().min(1).optional(),
      }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('get_research_brief', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const given = [input.person_id, input.thread_id, input.factsheet_id].filter(Boolean);
      if (given.length !== 1) throw new McpToolError('Give exactly one of person_id, thread_id or factsheet_id.');
      const db = fam.db;

      let personId = input.person_id;
      let threadId: string | undefined;
      let factsheetId = input.factsheet_id;
      if (input.thread_id) {
        const thread = await getThread(db, input.thread_id);
        if (!thread) throw new McpToolError(`No research thread ${input.thread_id}.`);
        threadId = thread.id;
        personId = thread.seedPersonId ?? undefined;
        if (!personId && thread.seedFactsheetId) factsheetId = thread.seedFactsheetId;
        if (!personId && !factsheetId) {
          throw new McpToolError(`Thread ${thread.id} has no seed person or factsheet; pass person_id or factsheet_id instead.`);
        }
      }
      if (factsheetId && !personId) {
        const sheet = await db.select({ id: factsheets.id, promotedPersonId: factsheets.promotedPersonId }).from(factsheets).where(eq(factsheets.id, factsheetId)).get();
        if (!sheet) throw new McpToolError(`No factsheet ${factsheetId}.`);
        if (sheet.promotedPersonId) personId = sheet.promotedPersonId;
      }

      if (personId) {
        await assertPersons(db, [personId]);
        return fitBrief(await personBrief(db, personId, { threadId }));
      }
      return fitBrief(await factsheetBrief(db, factsheetId!));
    }),
  );
}
