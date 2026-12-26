import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { FACTSHEET_STATUSES, FACT_SEX_VALUES, FACT_TYPES, factsheets, persons, researchFacts, researchItems, researchLinkPins, researchLinks, researchThreadEvents, researchThreads } from '@ancstra/db';
import { SEARCH_OUTCOMES, SEARCH_PROVIDER_KINDS } from '@ancstra/db/vocab';
import { executeProposeRelationship } from '@ancstra/ai';
import {
  assignFactToFactsheet,
  batchCreateFacts,
  checkDuplicates,
  createFactsheet,
  createFactsheetLink,
  saveResearchExcerpt,
  createThread,
  analyzeFactsheet,
  detectFactsheetConflicts,
  describeBlocking,
  reviewFactsheet,
  getFactsheet,
  getThread,
  isFactsheetPromotable,
  analyzeSupport,
  confidenceWarning,
  loadEvidenceItems,
  listFactsheetsWithCounts,
  listResearchItems,
  listThreads,
  getThreadsForPerson,
  tagPersonToItem,
  updateFactsheet,
} from '@ancstra/research';
import { parseDateToSort } from '@ancstra/shared';
import { CATEGORY_LABELS, REGION_LABELS, RESEARCH_LINKS, buildLinkUrl, type LinkContext } from '@ancstra/research/links';
import { researchChanged } from '@/lib/cache/research-changed';
import { assemblePersonDetail } from '@/lib/queries';
import { parseYear, personLinkContext } from '@/lib/research/link-context';
import type { FamilyDatabase } from '@ancstra/db';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { CreateSearchAttemptSchema } from '@/lib/validators/search-attempts';
import { insertSearchAttempt, listSearchAttempts } from '@/lib/research/search-attempts';
import { assertNotLiving, maskDuplicate } from '../privacy';
import {
  ADDITIVE, CONFIDENCE, DATE_FACT_TYPES, FACT_TYPE_HELP, NAME_FORMAT_HELP, READ_ONLY, assertThread, familyArg,
  decodeCursor, encodeCursor, isSexValue, logThreadEvent, threadArg,
} from './shared';
import { searchLogView } from './views';
import { reviewView } from './review';
import { derivedFromArg, loadSources, nothingSaved, quoteArg, quoteProblems, sourceKindArg } from './evidence';

export async function assertPersons(db: FamilyDatabase, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const found = await db
    .select({ id: persons.id })
    .from(persons)
    .where(and(inArray(persons.id, unique), isNull(persons.deletedAt)))
    .all();
  const missing = unique.filter((id) => !found.some((r) => r.id === id));
  if (missing.length > 0) throw new McpToolError(`Unknown person id(s): ${missing.join(', ')}.`);
  await assertNotLiving(db, unique);
}

async function assertFactsheets(db: FamilyDatabase, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const found = await db
    .select({ id: factsheets.id, status: factsheets.status })
    .from(factsheets)
    .where(inArray(factsheets.id, unique))
    .all();
  const missing = unique.filter((id) => !found.some((r) => r.id === id));
  if (missing.length > 0) throw new McpToolError(`Unknown factsheet id(s): ${missing.join(', ')}.`);
  const closed = found.filter((r) => r.status === 'promoted' || r.status === 'merged' || r.status === 'dismissed');
  if (closed.length > 0) {
    throw new McpToolError(`Factsheet ${closed[0].id} is ${closed[0].status} and can no longer change.`);
  }
}

const REGION_IDS = Object.keys(REGION_LABELS) as [keyof typeof REGION_LABELS, ...(keyof typeof REGION_LABELS)[]];
const CATEGORY_IDS = Object.keys(CATEGORY_LABELS) as [keyof typeof CATEGORY_LABELS, ...(keyof typeof CATEGORY_LABELS)[]];

function urlParts(url: string): { host: string; home: string } {
  try {
    const u = new URL(url);
    return { host: u.host, home: `${u.origin}/` };
  } catch {
    return { host: '', home: url };
  }
}

function registerLinksTool(server: McpServer) {
  server.registerTool(
    'get_research_links',
    {
      title: 'Get research links',
      description:
        'Lists external genealogy databases (Belarus/Lithuania, Russia/Ukraine, Poland, global, web search), with search URLs prefilled for the person when person_id is given. Many of these sites block automated access (bot checks, 403). If fetching a URL fails, give the URL to the user to open, and do not retry. Results are leads; save what you rely on with save_source.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().min(1).optional().describe('Prefill the search URLs for this person.'),
        region: z.enum(REGION_IDS).optional().describe('Only links of this region.'),
        category: z.enum(CATEGORY_IDS).optional().describe('Only links of this category.'),
      }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('get_research_links', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');

      let person:
        | { id: string }
        | { id: string; name: string; birth_year: number | null; death_year: number | null; birth_place: string | null }
        | null = null;
      let ctx: LinkContext = {};
      let living = false;
      if (input.person_id) {
        const detail = await assemblePersonDetail(fam.db, input.person_id);
        if (!detail) throw new McpToolError(`No person ${input.person_id} in ${fam.familyName}.`);
        if (detail.isLiving) {
          living = true;
          person = { id: detail.id };
        } else {
          ctx = personLinkContext(detail);
          person = {
            id: detail.id,
            name: [detail.givenName, detail.surname].filter(Boolean).join(' '),
            birth_year: parseYear(detail.birthDate) ?? null,
            death_year: parseYear(detail.deathDate) ?? null,
            birth_place: detail.birthPlace ?? null,
          };
        }
      }
      const hasName = !!(ctx.given || ctx.surname);

      const [customRows, pinRows] = await Promise.all([
        fam.db.select().from(researchLinks).orderBy(asc(researchLinks.name)).all(),
        fam.db
          .select({ linkKey: researchLinkPins.linkKey })
          .from(researchLinkPins)
          .where(eq(researchLinkPins.userId, caller.userId))
          .orderBy(asc(researchLinkPins.createdAt), sql`rowid`)
          .all(),
      ]);
      const pins = pinRows.map((r) => r.linkKey);

      const custom = customRows.map((c) => {
        const hasPlaceholder = /\{[^{}]*\}/.test(c.urlTemplate);
        const url = buildLinkUrl(c.urlTemplate, ctx);
        const { host, home } = urlParts(url);
        return {
          key: `custom:${c.id}`,
          name: c.name,
          url,
          home_url: home,
          host,
          region: c.region,
          category: c.category,
          languages: [] as string[],
          notes: c.notes ?? null,
          custom: true,
          prefilled: hasName && hasPlaceholder,
          template_status: null as 'verified' | 'reported' | null,
        };
      });
      const builtin = RESEARCH_LINKS.map((l) => {
        const url = buildLinkUrl(l, ctx);
        return {
          key: `builtin:${l.id}`,
          name: l.name,
          url,
          home_url: l.homeUrl,
          host: urlParts(l.homeUrl).host,
          region: l.region,
          category: l.category,
          languages: l.lang,
          notes: l.notes ?? null,
          custom: false,
          prefilled: hasName && !!l.searchTemplate,
          template_status: l.searchTemplate ? (l.templateStatus ?? 'verified') : null,
        };
      });

      const all = [...custom, ...builtin].filter(
        (l) => (!input.region || l.region === input.region) && (!input.category || l.category === input.category),
      );
      const pinned = pins
        .map((k) => all.find((l) => l.key === k))
        .filter((l): l is (typeof all)[number] => !!l);
      const pinnedKeys = new Set(pinned.map((l) => l.key));
      const links = [...pinned, ...all.filter((l) => !pinnedKeys.has(l.key))].map((l) => ({
        ...l,
        pinned: pinnedKeys.has(l.key),
      }));

      return {
        person,
        prefilled: hasName,
        ...(living
          ? { note: 'This person is living, so their name is not used. The links open each site\'s home page. Do not research living people.' }
          : {}),
        links,
      };
    }),
  );
}

const SEARCH_LOG_CAP = 50;
const LIST_DEFAULT_LIMIT = 25;
const EXCERPT_PREVIEW_CHARS = 200;

/** The first ~200 characters of an excerpt, cut at the character limit with an ellipsis. */
function excerptPreview(text: string | null | undefined): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT_PREVIEW_CHARS ? `${flat.slice(0, EXCERPT_PREVIEW_CHARS)}…` : flat;
}

export function registerResearchTools(server: McpServer) {
  registerLinksTool(server);
  server.registerTool(
    'list_research',
    {
      title: 'List saved research',
      description:
        'Sources (research items), factsheets and threads already saved in Ancstra. Check this before searching again so you build on earlier work instead of repeating it. Each source carries a short excerpt preview; get_source returns the whole excerpt. Filter with person_id, thread_id, status (factsheet status) and q (text in titles, excerpts and fact values; matching ignores case for plain letters only). Results are paged: when nextCursor is not null, pass it as cursor to get the next page of all three lists.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().optional().describe('Only research tied to this person.'),
        thread_id: z.string().optional().describe('Only research that belongs to this thread.'),
        status: z.enum(FACTSHEET_STATUSES).optional().describe('Only factsheets with this status.'),
        q: z.string().trim().min(1).max(200).optional().describe('Text to find in titles, excerpts and fact values.'),
        cursor: z.string().optional().describe('nextCursor from the previous page.'),
        limit: z.number().int().min(1).max(100).default(LIST_DEFAULT_LIMIT),
      }),
      annotations: READ_ONLY,
    },
    runTool('list_research', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      if (input.person_id) await assertNotLiving(fam.db, [input.person_id]);
      if (input.thread_id) await assertThread(fam.db, input.thread_id);
      const offset = input.cursor
        ? decodeCursor(input.cursor, (v): v is { o: number } =>
            !!v && typeof v === 'object' && Number.isInteger((v as { o?: unknown }).o) && (v as { o: number }).o >= 0).o
        : 0;
      const limit = input.limit;
      const needle = input.q?.toLowerCase();

      const [items, sheets, allThreads, searchLog] = await Promise.all([
        listResearchItems(fam.db, { personId: input.person_id, threadId: input.thread_id, q: input.q, limit: limit + 1, offset }),
        listFactsheetsWithCounts(fam.db, {
          personId: input.person_id, threadId: input.thread_id, status: input.status, q: input.q, limit: limit + 1, offset,
        }),
        input.thread_id
          ? getThread(fam.db, input.thread_id).then((t) => (t ? [t] : []))
          : input.person_id ? getThreadsForPerson(fam.db, input.person_id) : listThreads(fam.db, { status: 'active' }),
        input.person_id || input.thread_id
          ? listSearchAttempts(fam.db, { personId: input.person_id, threadId: input.thread_id, limit: SEARCH_LOG_CAP })
          : null,
      ]);
      const threads = needle
        ? allThreads.filter((t) => `${t.title} ${'summary' in t ? t.summary ?? '' : ''}`.toLowerCase().includes(needle))
        : allThreads;
      const hasMore = items.length > limit || sheets.length > limit || threads.length > offset + limit;
      return {
        sources: items.slice(0, limit).map((i) => ({
          id: i.id, title: i.title, url: i.url, status: i.status, createdAt: i.createdAt,
          excerpt: excerptPreview(i.fullText ?? i.snippet),
        })),
        factsheets: sheets.slice(0, limit).map((f) => ({
          id: f.id, title: f.title, status: f.status, facts: f.factCount, conflicts: f.conflictCount, links: f.linkCount,
        })),
        threads: threads.slice(offset, offset + limit).map((t) => ({ id: t.id, title: t.title, status: t.status })),
        nextCursor: hasMore ? encodeCursor({ o: offset + limit }) : null,
        ...(searchLog ? { searchLog: searchLogView(searchLog) } : {}),
      };
    }),
  );

  server.registerTool(
    'log_search',
    {
      title: 'Log a search',
      description:
        'Record a search you ran, in the person\'s search log, so nobody repeats it. Log EVERY search, including ones that found nothing, with the query exactly as you ran it. A "negative" or "inconclusive" outcome needs notes saying what you looked at. Give person_id, or a thread_id whose thread was started for a person. Pass research_item_id (from save_source) when the search produced a saved source.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().optional().describe('Tree person the search was about. Defaults to the thread\'s person.'),
        thread_id: threadArg,
        source: z.enum(SEARCH_PROVIDER_KINDS).describe('Kind of place searched; use "archive", "library", "family" or "other" with source_label for anything else.'),
        source_label: z.string().min(1).max(200).optional().describe('Name of the site or archive, e.g. "Testville State Archive".'),
        query: z.string().max(1000).optional().describe('The search terms exactly as run.'),
        outcome: z.enum(SEARCH_OUTCOMES),
        notes: z.string().max(2000).optional().describe('What you saw. Required for negative or inconclusive outcomes.'),
        research_item_id: z.string().uuid().optional().describe('Saved source this search produced (from save_source).'),
        searched_at: z.string().optional().describe('When the search was run (ISO date or datetime). Defaults to now.'),
      }),
      annotations: ADDITIVE,
    },
    runTool('log_search', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      await assertThread(fam.db, input.thread_id);
      let personId = input.person_id;
      if (!personId && input.thread_id) {
        const thread = await fam.db
          .select({ seedPersonId: researchThreads.seedPersonId })
          .from(researchThreads)
          .where(eq(researchThreads.id, input.thread_id))
          .get();
        personId = thread?.seedPersonId ?? undefined;
      }
      if (!personId) {
        throw new McpToolError('Say which person the search was about: pass person_id (this thread has no person of its own).');
      }
      await assertPersons(fam.db, [personId]);
      const parsed = CreateSearchAttemptSchema.safeParse({
        threadId: input.thread_id ?? null,
        researchItemId: input.research_item_id ?? null,
        providerKind: input.source,
        providerLabel: input.source_label ?? null,
        query: input.query ?? null,
        searchedAt: input.searched_at ?? new Date(),
        outcome: input.outcome,
        notes: input.notes ?? null,
      });
      if (!parsed.success) {
        throw new McpToolError(parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
      }
      const row = await insertSearchAttempt(fam.db, { personId, userId: caller.userId, data: parsed.data });
      revalidateTag(`search-attempts:person:${personId}`, 'max');
      await logThreadEvent(fam.db, input.thread_id, {
        eventType: 'note_added',
        actorId: caller.userId,
        personId,
        researchItemId: input.research_item_id,
        reason: `Searched ${row.providerLabel ?? row.providerKind}: ${row.outcome}`,
        payload: { via: 'mcp', kind: 'search_logged', searchAttemptId: row.id },
      });
      return { id: row.id, personId, outcome: row.outcome };
    }),
  );

  server.registerTool(
    'get_factsheet',
    {
      title: 'Get a factsheet',
      description:
        'A factsheet (working hypothesis about one person) with its facts (each with its quote and independentSources: how many independent sources state the same or a compatible value; reprints of one document count once), warnings (facts whose confidence is higher than their sources allow; confidence is never changed for you), links to other factsheets, conflicts (values that really disagree), compatible values (same thing at different precision, e.g. "1903" and "abt 1903"; they do not block promotion), likely duplicates already in the tree, and whether it can be promoted.',
      inputSchema: z.object({ family: familyArg, factsheet_id: z.string().min(1) }),
      annotations: READ_ONLY,
    },
    runTool('get_factsheet', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const sheet = await getFactsheet(fam.db, input.factsheet_id);
      if (!sheet) throw new McpToolError(`No factsheet ${input.factsheet_id}.`);
      const [{ conflicts, compatible }, duplicates, promotable, history] = await Promise.all([
        analyzeFactsheet(fam.db, sheet.id),
        checkDuplicates(fam.db, sheet.id),
        isFactsheetPromotable(fam.db, sheet.id),
        fam.db
          .select()
          .from(researchThreadEvents)
          .where(and(eq(researchThreadEvents.factsheetId, sheet.id), inArray(researchThreadEvents.eventType, ['conflict_resolved', 'note_added', 'gedcom_disputed'])))
          .orderBy(desc(researchThreadEvents.occurredAt), desc(researchThreadEvents.id))
          .limit(20)
          .all(),
      ]);
      const items = await loadEvidenceItems(fam.db, sheet.facts.flatMap((f) => (f.researchItemId ? [f.researchItemId] : [])));
      const support = new Map(sheet.facts.map((f) => [f.id, analyzeSupport(f, sheet.facts, items)]));
      const warnings = sheet.facts.flatMap((f) => {
        const message = confidenceWarning(f.confidence, support.get(f.id)!);
        return message ? [{ factId: f.id, type: f.factType, confidence: f.confidence, message }] : [];
      });
      return {
        id: sheet.id,
        title: sheet.title,
        status: sheet.status,
        notes: sheet.notes,
        promotedPersonId: sheet.promotedPersonId,
        facts: sheet.facts.map((f) => ({
          id: f.id, type: f.factType, value: f.factValue, confidence: f.confidence,
          accepted: f.accepted, sourceId: f.researchItemId, quote: f.quote,
          independentSources: support.get(f.id)!.independentSources,
        })),
        warnings,
        links: sheet.links.map((l) => ({
          id: l.id, from: l.fromFactsheetId, to: l.toFactsheetId, relationship: l.relationshipType, confidence: l.confidence,
        })),
        conflicts: conflicts.map((c) => ({ type: c.factType, values: c.facts.map((f) => ({ factId: f.id, value: f.factValue })) })),
        // Values that differ only in precision or looseness ("1903", "abt 1903"). They do not block promotion.
        compatible: compatible.map((c) => ({ type: c.factType, values: c.facts.map((f) => ({ factId: f.id, value: f.factValue })) })),
        duplicates: duplicates.slice(0, 5).map(maskDuplicate),
        promotable: promotable.promotable,
        blockers: promotable.blockers,
        // Decisions recorded about this factsheet (resolved conflicts, corrected facts, dismissal), newest first.
        history: history.map((e) => ({
          id: e.id, type: e.eventType, at: e.occurredAt, threadId: e.threadId, reason: e.reason,
          payload: e.payloadJson ? JSON.parse(e.payloadJson) : null,
        })),
      };
    }),
  );

  server.registerTool(
    'start_thread',
    {
      title: 'Start a research thread',
      description:
        'Open a research thread (a question being worked on, e.g. "Who were Anna Kowalski\'s parents?"). Pass its id as thread_id to later calls so the user can follow the work step by step.',
      inputSchema: z.object({
        family: familyArg,
        title: z.string().min(3).max(200),
        person_id: z.string().optional().describe('Tree person the question is about.'),
        summary: z.string().max(2000).optional(),
      }),
      annotations: ADDITIVE,
    },
    runTool('start_thread', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      if (input.person_id) await assertPersons(fam.db, [input.person_id]);
      const thread = await createThread(fam.db, {
        title: input.title.trim(),
        seedPersonId: input.person_id,
        summary: input.summary,
        createdBy: caller.userId,
      });
      await logThreadEvent(fam.db, thread.id, {
        eventType: 'thread_started',
        actorId: caller.userId,
        personId: input.person_id,
        payload: { via: 'mcp' },
      });
      researchChanged();
      return { threadId: thread.id, title: thread.title };
    }),
  );

  server.registerTool(
    'save_source',
    {
      title: 'Save a source',
      description:
        'Save one passage you relied on, with a verbatim excerpt of the text that supports your claims. Every fact must point to a saved source. One page may hold several records (forum posts, register entries): call this once per passage, each with its own excerpt and a locator. Returns status "created" (new URL), "added_excerpt" (this URL was saved before, but this excerpt is new, so it gets its own source id) or "exists" (the same excerpt of this URL is already saved: its id is returned and title, notes, locator, source_kind and derived_from_source_id are not changed; use update_source for those). Say what kind of source it is with source_kind (primary, derivative or authored) and, for a reprint or index of a document you already saved, derived_from_source_id: this is how independent corroboration is counted.',
      inputSchema: z.object({
        family: familyArg,
        title: z.string().min(3).max(300).describe('What the record is, e.g. "1900 US Census, Cook County, IL, ED 1023, sheet 5A".'),
        url: z.url({ protocol: /^https?$/ }).max(2000),
        excerpt: z
          .string()
          .min(20)
          .max(20000)
          .describe('Exact text copied from the source (transcription for images). No paraphrase, no summary.'),
        locator: z.string().max(200).optional().describe('Where on the page the excerpt is, e.g. "post #12" or "page 34, entry 5". Tells records on one page apart.'),
        source_kind: sourceKindArg,
        derived_from_source_id: derivedFromArg,
        notes: z.string().max(4000).optional().describe('Your reading of the source: who is who, doubts, what is missing.'),
        person_ids: z.array(z.string()).max(20).optional().describe('Tree people this source is about.'),
        search_query: z.string().max(300).optional().describe('The search that found it.'),
        thread_id: threadArg,
      }),
      annotations: ADDITIVE,
    },
    runTool('save_source', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      await assertThread(fam.db, input.thread_id);
      await assertPersons(fam.db, input.person_ids ?? []);
      if (input.derived_from_source_id && !(await loadSources(fam.db, [input.derived_from_source_id])).size) {
        throw new McpToolError(`derived_from_source_id: no saved source ${input.derived_from_source_id}.`);
      }

      const saved = await saveResearchExcerpt(fam.db, {
        title: input.title.trim(),
        url: input.url,
        snippet: input.excerpt.slice(0, 300),
        fullText: input.excerpt,
        locator: input.locator?.trim() || undefined,
        sourceKind: input.source_kind,
        derivedFromItemId: input.derived_from_source_id,
        notes: input.notes,
        discoveryMethod: 'ai_suggestion',
        searchQuery: input.search_query,
        createdBy: caller.userId,
      });
      const itemId = saved.id;

      for (const personId of new Set(input.person_ids ?? [])) {
        try {
          await tagPersonToItem(fam.db, itemId, personId);
        } catch {
          /* already tagged */
        }
      }
      if (saved.status !== 'exists') {
        await logThreadEvent(fam.db, input.thread_id, {
          eventType: 'item_attached',
          actorId: caller.userId,
          researchItemId: itemId,
          payload: { via: 'mcp', url: input.url, locator: input.locator ?? null },
        });
      }
      return { sourceId: itemId, status: saved.status, alreadySaved: saved.status === 'exists' };
    }),
  );

  server.registerTool(
    'add_facts',
    {
      title: 'Add facts from a source',
      description:
        'Record facts read from one saved source. One fact is one claim (a date, a place, a name, a relationship). Keep the source\'s own wording for dates and places ("abt 1852", "Wilno, Russian Empire"); do not normalise or guess. Use person_id when the fact is about someone already in the tree, factsheet_id when it belongs to a hypothesis. ' + NAME_FORMAT_HELP + ' Give each fact a quote: the exact words of the source that state it (checked against the saved excerpt; only whitespace is ignored). A fact with confidence "high" must have one. Returns facts: [{id, type, value}] in the order sent.',
      inputSchema: z.object({
        family: familyArg,
        source_id: z.string().min(1).describe('Id from save_source.'),
        facts: z
          .array(
            z
              .object({
                type: z.enum(FACT_TYPES).describe(FACT_TYPE_HELP),
                value: z.string().min(1).max(500),
                confidence: CONFIDENCE,
                quote: quoteArg,
                person_id: z.string().optional(),
                factsheet_id: z.string().optional(),
              })
              .refine((f) => f.type !== 'sex' || isSexValue(f.value), {
                message: `A sex fact's value must be one of ${FACT_SEX_VALUES.join(', ')}.`,
                path: ['value'],
              }),
          )
          .min(1)
          .max(50),
        thread_id: threadArg,
      }),
      annotations: ADDITIVE,
    },
    runTool('add_facts', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      await assertThread(fam.db, input.thread_id);
      const source = await fam.db
        .select({ id: researchItems.id, fullText: researchItems.fullText })
        .from(researchItems)
        .where(eq(researchItems.id, input.source_id))
        .get();
      if (!source) throw new McpToolError(`No saved source ${input.source_id}; call save_source first.`);
      const quoteErrors = input.facts.flatMap((f, i) => quoteProblems(`facts[${i}]`, { quote: f.quote, confidence: f.confidence }, source));
      if (quoteErrors.length > 0) nothingSaved(quoteErrors);
      await assertPersons(fam.db, input.facts.flatMap((f) => (f.person_id ? [f.person_id] : [])));
      await assertFactsheets(fam.db, input.facts.flatMap((f) => (f.factsheet_id ? [f.factsheet_id] : [])));

      const created = await batchCreateFacts(
        fam.db,
        input.facts.map((f) => ({
          personId: f.person_id ?? null,
          factType: f.type,
          factValue: f.type === 'sex' ? f.value.trim().toUpperCase() : f.value.trim(),
          factDateSort: DATE_FACT_TYPES.has(f.type) ? parseDateToSort(f.value) ?? undefined : undefined,
          researchItemId: source.id,
          factsheetId: f.factsheet_id,
          quote: f.quote?.trim(),
          confidence: f.confidence,
          // Read from a saved research item, not a formal citation yet.
          provenance: 'derived' as const,
          extractionMethod: 'ai_extracted' as const,
        })),
      );
      for (const fact of created) {
        await logThreadEvent(fam.db, input.thread_id, {
          eventType: 'fact_extracted',
          actorId: caller.userId,
          researchItemId: source.id,
          researchFactId: fact.id,
          personId: fact.personId ?? undefined,
          factsheetId: fact.factsheetId ?? undefined,
          payload: { via: 'mcp' },
        });
      }
      researchChanged();
      // `facts` is in input order; `factIds` stays for older callers.
      return {
        factIds: created.map((f) => f.id),
        facts: created.map((f) => ({ id: f.id, type: f.factType, value: f.factValue })),
      };
    }),
  );

  server.registerTool(
    'build_factsheet',
    {
      title: 'Create or extend a factsheet',
      description:
        'Group facts into a factsheet: one hypothesis about one person not yet (or not certainly) in the tree. Omit factsheet_id to create one (title required). Set ready=true when the evidence is complete; the user reviews ready factsheets and decides whether to promote them. ready=true is refused while review_factsheet finds blocking issues (an unsourced fact, a quote not in its source, an unresolved conflict, impossible dates, a parent known only from a patronymic, a tie to a living person): the facts and title are still saved, the factsheet stays a draft and the issues are listed. check_only=true returns that review without writing anything. Already-ready factsheets keep their status. Returns conflicts and likely duplicates in the tree.',
      inputSchema: z.object({
        family: familyArg,
        factsheet_id: z.string().optional(),
        title: z.string().min(2).max(200).optional().describe('Usually the person\'s name with a distinguishing detail, e.g. "Jan Nowak (b. abt 1850, Kraków)".'),
        fact_ids: z.array(z.string()).max(100).default([]),
        notes: z.string().max(4000).optional().describe('Reasoning: why these facts are the same person, what is still uncertain.'),
        ready: z.boolean().default(false),
        check_only: z.boolean().default(false).describe('Only review the factsheet as it is (needs factsheet_id): returns the review_factsheet result and writes nothing, so title, notes, fact_ids and ready are not applied.'),
        thread_id: threadArg,
      }),
      annotations: ADDITIVE,
    },
    runTool('build_factsheet', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      await assertThread(fam.db, input.thread_id);

      if (input.check_only) {
        if (!input.factsheet_id) throw new McpToolError('check_only reviews an existing factsheet: pass factsheet_id.');
        if (input.fact_ids.length > 0) throw new McpToolError('check_only writes nothing, so fact_ids are not applied: add them first, or leave them out.');
        const existing = await fam.db.select({ id: factsheets.id, status: factsheets.status }).from(factsheets).where(eq(factsheets.id, input.factsheet_id)).get();
        if (!existing) throw new McpToolError(`No factsheet ${input.factsheet_id}.`);
        return { factsheetId: existing.id, checkOnly: true, status: existing.status, ...reviewView(await reviewFactsheet(fam.db, existing.id)) };
      }

      let factsheetId = input.factsheet_id;
      const isNew = !factsheetId;
      const alreadyReady = factsheetId
        ? (await fam.db.select({ status: factsheets.status }).from(factsheets).where(eq(factsheets.id, factsheetId)).get())?.status === 'ready'
        : false;
      if (factsheetId) {
        await assertFactsheets(fam.db, [factsheetId]);
      } else {
        if (!input.title) throw new McpToolError('title is required when creating a factsheet.');
        const sheet = await createFactsheet(fam.db, {
          title: input.title.trim(),
          notes: input.notes,
          createdBy: caller.userId,
        });
        factsheetId = sheet.id;
        if (input.thread_id) {
          await fam.db.update(factsheets).set({ createdThreadId: input.thread_id }).where(eq(factsheets.id, factsheetId)).run();
        }
      }

      const factIds = [...new Set(input.fact_ids)];
      if (factIds.length > 0) {
        const found = await fam.db
          .select({ id: researchFacts.id })
          .from(researchFacts)
          .where(inArray(researchFacts.id, factIds))
          .all();
        const missing = factIds.filter((id) => !found.some((r) => r.id === id));
        if (missing.length > 0) throw new McpToolError(`Unknown fact id(s): ${missing.join(', ')}.`);
        for (const id of factIds) await assignFactToFactsheet(fam.db, id, factsheetId);
      }

      if (!isNew && (input.title || input.notes !== undefined)) {
        await updateFactsheet(fam.db, factsheetId, { title: input.title?.trim(), notes: input.notes });
      }
      if (isNew) {
        await logThreadEvent(fam.db, input.thread_id, {
          eventType: 'factsheet_created',
          actorId: caller.userId,
          factsheetId,
          payload: { via: 'mcp' },
        });
      }
      if (input.ready && !alreadyReady) {
        // The check applies when a factsheet is being set to ready, not to ones that already are.
        const { blocking } = await reviewFactsheet(fam.db, factsheetId);
        if (blocking.length > 0) {
          researchChanged();
          revalidateTag(`factsheet-${factsheetId}`, 'max');
          throw new McpToolError(
            `Factsheet ${factsheetId} was saved as a draft but not marked ready: ${blocking.length} blocking issue${blocking.length === 1 ? '' : 's'}.\n${describeBlocking(blocking)}\nFix them (update_facts, resolve_conflict, …) and call build_factsheet with ready=true again; build_factsheet with check_only=true shows the review without writing.`,
          );
        }
        await updateFactsheet(fam.db, factsheetId, { status: 'ready' });
      }
      researchChanged();
      revalidateTag(`factsheet-${factsheetId}`, 'max');

      const [conflicts, duplicates] = await Promise.all([
        detectFactsheetConflicts(fam.db, factsheetId),
        checkDuplicates(fam.db, factsheetId),
      ]);
      return {
        factsheetId,
        status: input.ready || alreadyReady ? 'ready' : undefined,
        conflicts: conflicts.map((c) => ({ type: c.factType, values: c.facts.map((f) => f.factValue) })),
        duplicates: duplicates.slice(0, 5).map(maskDuplicate),
      };
    }),
  );

  server.registerTool(
    'link_factsheets',
    {
      title: 'Link two factsheets',
      description:
        'Record a family relationship between two factsheets. For parent_child, from is the parent and to is the child. Linked factsheets can later be promoted together as a family unit.',
      inputSchema: z.object({
        family: familyArg,
        from_factsheet_id: z.string().min(1),
        to_factsheet_id: z.string().min(1),
        relationship: z.enum(['parent_child', 'spouse', 'partner', 'sibling']),
        confidence: CONFIDENCE,
        evidence_fact_id: z.string().optional().describe('The fact (e.g. a parent_name fact) that shows the relationship.'),
        thread_id: threadArg,
      }),
      annotations: ADDITIVE,
    },
    runTool('link_factsheets', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      if (input.from_factsheet_id === input.to_factsheet_id) {
        throw new McpToolError('A factsheet cannot be linked to itself.');
      }
      await assertThread(fam.db, input.thread_id);
      await assertFactsheets(fam.db, [input.from_factsheet_id, input.to_factsheet_id]);
      let link;
      try {
        link = await createFactsheetLink(fam.db, {
          fromFactsheetId: input.from_factsheet_id,
          toFactsheetId: input.to_factsheet_id,
          relationshipType: input.relationship,
          sourceFactId: input.evidence_fact_id,
          confidence: input.confidence,
        });
      } catch (err) {
        if (String(err).includes('UNIQUE')) throw new McpToolError('These factsheets are already linked that way.');
        throw err;
      }
      await logThreadEvent(fam.db, input.thread_id, {
        eventType: 'factsheet_linked',
        actorId: caller.userId,
        factsheetId: input.from_factsheet_id,
        linkId: link.id,
        payload: { via: 'mcp', to: input.to_factsheet_id, relationship: input.relationship },
      });
      researchChanged();
      return { linkId: link.id };
    }),
  );

  server.registerTool(
    'propose_relationship',
    {
      title: 'Propose a relationship between tree people',
      description:
        'Suggest a relationship between two people who are both already in the tree. It is saved as a draft factsheet carrying the relationship; the user reviews it and decides whether to apply it.',
      inputSchema: z.object({
        family: familyArg,
        person1_id: z.string().min(1).describe('For parent_child: the parent.'),
        person2_id: z.string().min(1).describe('For parent_child: the child.'),
        relationship: z.enum(['parent_child', 'partner', 'sibling']),
        evidence: z.string().min(10).max(2000).describe('What the sources say, citing source ids.'),
        confidence: z.number().min(0).max(1),
        source_id: z.string().optional(),
        thread_id: threadArg,
      }),
      annotations: ADDITIVE,
    },
    runTool('propose_relationship', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      await assertThread(fam.db, input.thread_id);
      const result = await executeProposeRelationship(fam.db, {
        person1Id: input.person1_id,
        person2Id: input.person2_id,
        relationshipType: input.relationship,
        evidence: input.evidence,
        confidence: input.confidence,
        sourceRecordId: input.source_id,
        threadId: input.thread_id ?? null,
        actorId: caller.userId,
      });
      if (!result.factsheetId) throw new McpToolError(result.message);
      researchChanged();
      return { factsheetId: result.factsheetId, status: result.status, message: result.message };
    }),
  );
}
