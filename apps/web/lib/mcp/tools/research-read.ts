import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { SOURCE_KINDS, factsheets, researchFacts, researchThreadEvents, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import {
  abandonThread,
  getResearchItem,
  getThread,
  listCandidates,
  getThreadTimelinePage,
  listFactsheets,
  pauseThread,
  resolveThread,
  recordEvent,
  resumeThread,
  updateResearchItemEvidence,
  updateResearchItemNotes,
  wouldCycle,
  updateThread,
} from '@ancstra/research';
import { listSearchAttempts } from '@/lib/research/search-attempts';
import { McpToolError, openFamily } from '../auth';
import { livingPersonIds, maskPersonsById } from '../privacy';
import { runTool } from '../tool-kit';
import { READ_ONLY, assertThread, decodeCursor, encodeCursor, familyArg, threadArg } from './shared';
import { SOURCE_KIND_HELP } from './evidence';
import { searchLogView } from './views';

const TIMELINE_DEFAULT = 20;
const THREAD_SHEETS_CAP = 100;
const THREAD_SEARCH_CAP = 50;
const THREAD_STATUSES = ['active', 'paused', 'resolved', 'abandoned'] as const;

const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Fact rows as Claude sees them: the value of a fact about a living person is withheld. */
export async function factViews(db: FamilyDatabase, rows: Array<typeof researchFacts.$inferSelect>) {
  const living = await livingPersonIds(db, rows.flatMap((r) => (r.personId ? [r.personId] : [])));
  const sheetIds = [...new Set(rows.flatMap((r) => (r.factsheetId ? [r.factsheetId] : [])))];
  const sheets = sheetIds.length
    ? await db.select({ id: factsheets.id, status: factsheets.status }).from(factsheets).where(inArray(factsheets.id, sheetIds)).all()
    : [];
  const statusOf = new Map(sheets.map((s) => [s.id, s.status]));
  return rows.map((f) => ({
    id: f.id,
    type: f.factType,
    value: f.personId && living.has(f.personId) ? null : f.factValue,
    quote: f.personId && living.has(f.personId) ? null : f.quote,
    confidence: f.confidence,
    factsheetId: f.factsheetId,
    status: f.factsheetId ? statusOf.get(f.factsheetId) ?? null : null,
    accepted: f.accepted,
    contested: f.contested,
  }));
}

/** Corrections recorded by update_facts, newest first, for the given facts. */
export async function factCorrections(db: FamilyDatabase, factIds: string[]) {
  if (factIds.length === 0) return new Map<string, Array<{ at: string; oldValue: unknown; newValue: unknown; reason: string | null }>>();
  const rows = await db
    .select({ factId: researchThreadEvents.researchFactId, at: researchThreadEvents.occurredAt, reason: researchThreadEvents.reason, payload: researchThreadEvents.payloadJson })
    .from(researchThreadEvents)
    .where(and(
      inArray(researchThreadEvents.researchFactId, factIds),
      sql`json_extract(${researchThreadEvents.payloadJson}, '$.kind') = 'fact_corrected'`,
    ))
    .orderBy(desc(researchThreadEvents.occurredAt))
    .all();
  const out = new Map<string, Array<{ at: string; oldValue: unknown; newValue: unknown; reason: string | null }>>();
  for (const r of rows) {
    const p = parseJson(r.payload) as { oldValue?: unknown; newValue?: unknown } | null;
    const list = out.get(r.factId!) ?? [];
    list.push({ at: r.at, oldValue: p?.oldValue ?? null, newValue: p?.newValue ?? null, reason: r.reason });
    out.set(r.factId!, list);
  }
  return out;
}

const STATUS_EVENT = { paused: 'thread_paused', resolved: 'thread_resolved', abandoned: 'thread_abandoned' } as const;

export function registerResearchReadTools(server: McpServer) {
  server.registerTool(
    'get_source',
    {
      title: 'Get a saved source',
      description:
        'One saved source in full: the whole excerpt (fullText), your notes, its sourceKind (primary, derivative, authored or null) and derivedFromSourceId (the source it relies on), url, title, locator, when it was saved, the tree people it is about (a person who may be living appears as an id only) and every fact that cites it, with the factsheet each fact sits in and that factsheet\'s status. list_research only shows a short preview. Facts that were corrected carry their earlier values in corrections.',
      inputSchema: z.object({ family: familyArg, source_id: z.string().min(1) }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('get_source', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      const item = await getResearchItem(fam.db, input.source_id);
      if (!item) throw new McpToolError(`No saved source ${input.source_id}.`);
      const rows = await fam.db.select().from(researchFacts).where(eq(researchFacts.researchItemId, item.id)).orderBy(researchFacts.createdAt, researchFacts.id).all();
      const [facts, persons, corrections] = await Promise.all([
        factViews(fam.db, rows),
        maskPersonsById(fam.db, item.personIds),
        factCorrections(fam.db, rows.map((r) => r.id)),
      ]);
      return {
        id: item.id,
        title: item.title,
        url: item.url,
        locator: item.locator,
        sourceKind: item.sourceKind,
        derivedFromSourceId: item.derivedFromItemId,
        notes: item.notes,
        fullText: item.fullText,
        savedAt: item.createdAt,
        updatedAt: item.updatedAt,
        status: item.status,
        persons,
        facts: facts.map((f) => ({ ...f, ...(corrections.has(f.id) ? { corrections: corrections.get(f.id) } : {}) })),
      };
    }),
  );

  server.registerTool(
    'update_source_notes',
    {
      title: 'Update a source\'s notes',
      description:
        'Replace the notes of a saved source (your reading of it: who is who, doubts, what is missing). The excerpt can never be changed through the connector: it is a quotation. To record a different reading, change the notes or save the passage again with save_source.',
      inputSchema: z.strictObject({
        family: familyArg,
        source_id: z.string().min(1),
        notes: z.string().max(4000).describe('The full new notes; replaces the old ones. An empty string clears them.'),
      }),
      annotations: WRITE,
    },
    runTool('update_source_notes', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      const item = await getResearchItem(fam.db, input.source_id);
      if (!item) throw new McpToolError(`No saved source ${input.source_id}.`);
      await updateResearchItemNotes(fam.db, item.id, input.notes);
      return { sourceId: item.id, notes: input.notes };
    }),
  );

  server.registerTool(
    'update_source',
    {
      title: 'Update a source\'s kind or derivation',
      description:
        `Set what kind of source a saved source is (source_kind) and which saved source it relies on (derived_from_source_id: it is a reprint, an index or a copy of that document). This decides how many independent sources stand behind a fact in get_factsheet. ${SOURCE_KIND_HELP} Pass null to clear a value. The excerpt can never be changed through the connector, and notes have update_source_notes. Pass thread_id to log the change in a thread.`,
      inputSchema: z.strictObject({
        family: familyArg,
        source_id: z.string().min(1),
        source_kind: z.enum(SOURCE_KINDS).nullable().optional(),
        derived_from_source_id: z.string().min(1).nullable().optional(),
        thread_id: threadArg,
      }),
      annotations: WRITE,
    },
    runTool('update_source', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      if (input.thread_id) await assertThread(fam.db, input.thread_id);
      const item = await getResearchItem(fam.db, input.source_id);
      if (!item) throw new McpToolError(`No saved source ${input.source_id}.`);
      if (input.source_kind === undefined && input.derived_from_source_id === undefined) {
        throw new McpToolError('Nothing to change: give source_kind and/or derived_from_source_id (null clears).');
      }
      if (input.derived_from_source_id) {
        if (!(await getResearchItem(fam.db, input.derived_from_source_id))) {
          throw new McpToolError(`derived_from_source_id: no saved source ${input.derived_from_source_id}.`);
        }
        if (await wouldCycle(fam.db, item.id, input.derived_from_source_id)) {
          throw new McpToolError('derived_from_source_id: a source cannot rely on itself, directly or through other sources.');
        }
      }
      const next = {
        sourceKind: input.source_kind === undefined ? item.sourceKind : input.source_kind,
        derivedFromItemId: input.derived_from_source_id === undefined ? item.derivedFromItemId : input.derived_from_source_id,
      };
      await withFamilyTransaction(fam.db, async (tx) => {
        await updateResearchItemEvidence(tx, item.id, next);
        if (input.thread_id) {
          await recordEvent(tx, {
            threadId: input.thread_id,
            eventType: 'note_added',
            actorId: caller.userId,
            researchItemId: item.id,
            reason: 'Source kind or derivation updated',
            payload: {
              via: 'mcp', kind: 'source_updated', sourceId: item.id,
              from: { sourceKind: item.sourceKind, derivedFromSourceId: item.derivedFromItemId },
              to: { sourceKind: next.sourceKind, derivedFromSourceId: next.derivedFromItemId },
            },
          });
        }
      });
      revalidateTag('factsheets', 'max');
      return { sourceId: item.id, sourceKind: next.sourceKind, derivedFromSourceId: next.derivedFromItemId };
    }),
  );

  server.registerTool(
    'get_thread',
    {
      title: 'Get a research thread',
      description:
        'A research thread: its question, summary, status (with the reason it was paused, resolved or abandoned), seed person (an id only when they may be living), the factsheets created in or attached to it, its search log, its candidates (set_candidates) and a page of its timeline, newest first. When nextCursor is not null, pass it as cursor to read older events; later pages carry only the timeline.',
      inputSchema: z.object({
        family: familyArg,
        thread_id: z.string().min(1),
        cursor: z.string().optional().describe('nextCursor from the previous page of the timeline.'),
        limit: z.number().int().min(1).max(50).default(TIMELINE_DEFAULT).describe('Timeline events per page.'),
      }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('get_thread', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      const thread = await getThread(fam.db, input.thread_id);
      if (!thread) throw new McpToolError(`No research thread ${input.thread_id}.`);
      const cursor = input.cursor
        ? decodeCursor(input.cursor, (v): v is { occurredAt: string; id: string } =>
            !!v && typeof v === 'object' && typeof (v as { occurredAt?: unknown }).occurredAt === 'string' && typeof (v as { id?: unknown }).id === 'string')
        : undefined;
      const page = await getThreadTimelinePage(fam.db, thread.id, { limit: input.limit, cursor });
      const timeline = {
        events: page.events.map((e) => ({
          id: e.id,
          type: e.eventType,
          at: e.occurredAt,
          reason: e.reason,
          personId: e.personId,
          factsheetId: e.factsheetId,
          sourceId: e.researchItemId,
          factId: e.researchFactId,
          linkId: e.linkId,
          payload: parseJson(e.payloadJson),
        })),
        nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
      };
      if (cursor) return { id: thread.id, timeline };

      const [seed, sheets, attempts, statusEvent, candidateRows] = await Promise.all([
        thread.seedPersonId ? maskPersonsById(fam.db, [thread.seedPersonId]) : [],
        listFactsheets(fam.db, { threadId: thread.id, limit: THREAD_SHEETS_CAP }),
        listSearchAttempts(fam.db, { threadId: thread.id, limit: THREAD_SEARCH_CAP }),
        thread.status === 'active'
          ? null
          : fam.db
              .select({ reason: researchThreadEvents.reason })
              .from(researchThreadEvents)
              .where(and(eq(researchThreadEvents.threadId, thread.id), eq(researchThreadEvents.eventType, STATUS_EVENT[thread.status])))
              .orderBy(desc(researchThreadEvents.occurredAt))
              .limit(1)
              .get(),
        listCandidates(fam.db, thread.id),
      ]);
      const candidateSheets = candidateRows.length
        ? await fam.db.select({ id: factsheets.id, title: factsheets.title }).from(factsheets).where(inArray(factsheets.id, candidateRows.map((c) => c.factsheetId))).all()
        : [];
      const candidateTitle = new Map(candidateSheets.map((f) => [f.id, f.title]));
      return {
        id: thread.id,
        title: thread.title,
        summary: thread.summary,
        status: thread.status,
        statusReason: statusEvent?.reason ?? null,
        seedPerson: seed[0] ?? null,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        closedAt: thread.closedAt,
        eventCount: thread.eventCount,
        factsheets: sheets.map((f) => ({ id: f.id, title: f.title, status: f.status })),
        searchLog: searchLogView(attempts),
        candidates: candidateRows.map((c) => ({
          factsheetId: c.factsheetId, title: candidateTitle.get(c.factsheetId) ?? null, role: c.role, status: c.status, reason: c.reason, updatedAt: c.updatedAt,
        })),
        timeline,
      };
    }),
  );

  server.registerTool(
    'update_thread',
    {
      title: 'Update a research thread',
      description:
        'Change a thread\'s title or summary, or move it between statuses (active, paused, resolved, abandoned). A status change needs a reason (why it is paused, what answered the question, why it was given up); it is kept in the thread\'s timeline and shown by get_thread as statusReason.',
      inputSchema: z.object({
        family: familyArg,
        thread_id: z.string().min(1),
        title: z.string().min(3).max(200).optional(),
        summary: z.string().max(2000).optional().describe('What the thread has found so far; replaces the old summary.'),
        status: z.enum(THREAD_STATUSES).optional(),
        reason: z.string().min(1).max(1000).optional().describe('Required with status.'),
      }),
      annotations: WRITE,
    },
    runTool('update_thread', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      const thread = await getThread(fam.db, input.thread_id);
      if (!thread) throw new McpToolError(`No research thread ${input.thread_id}.`);
      if (input.title === undefined && input.summary === undefined && input.status === undefined) {
        throw new McpToolError('Nothing to change: give title, summary or status.');
      }
      const reason = input.reason?.trim();
      if (input.status !== undefined) {
        if (!reason) throw new McpToolError('A status change needs a reason: say why in `reason`.');
        if (input.status === thread.status) throw new McpToolError(`The thread is already ${thread.status}.`);
      }

      if (input.title !== undefined || input.summary !== undefined) {
        await updateThread(fam.db, thread.id, { title: input.title?.trim(), summary: input.summary });
      }
      if (input.status === 'paused') await pauseThread(fam.db, thread.id, caller.userId, reason);
      if (input.status === 'resolved') await resolveThread(fam.db, thread.id, caller.userId, reason);
      if (input.status === 'abandoned') await abandonThread(fam.db, thread.id, caller.userId, reason);
      if (input.status === 'active') await resumeThread(fam.db, thread.id, caller.userId, reason);

      revalidateTag('threads-list', 'max');
      revalidateTag(`thread:${thread.id}`, 'max');
      const fresh = await getThread(fam.db, thread.id);
      return { id: thread.id, title: fresh?.title, summary: fresh?.summary, status: fresh?.status };
    }),
  );
}
