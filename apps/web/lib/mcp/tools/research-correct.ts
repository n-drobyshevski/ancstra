import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  factsheetLinks,
  factsheets,
  researchFacts,
  researchThreadEvents,
  withFamilyTransaction,
  type FamilyDatabase,
} from '@ancstra/db';
import {
  deleteFactsheetLink,
  disputeBlocker,
  disputeFact,
  disputeMessage,
  recordEvent,
  resolveFactsheetConflict,
  updateFactsheet,
} from '@ancstra/research';
import { parseDateToSort } from '@ancstra/shared';
import { McpToolError, openFamily } from '../auth';
import { LIVING_REFUSAL, livingPersonIds } from '../privacy';
import { runTool } from '../tool-kit';
import { DATE_FACT_TYPES, assertThread, familyArg, isSexValue, revalidateResearch, threadArg } from './shared';
import { factViews } from './research-read';
import { loadSources, quoteArg, quoteProblems } from './evidence';

const MAX_CHANGES = 50;
const CONFIDENCES = ['high', 'medium', 'low'] as const;

const EDIT = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

/** What a refusal says when something already reached the tree. */
const PROMOTED_HELP = 'tree edits go through update_person';

type Sheet = Pick<typeof factsheets.$inferSelect, 'id' | 'title' | 'status' | 'promotedPersonId' | 'createdThreadId'>;

/** Why a factsheet cannot change through these tools, or null. */
function factsheetBlocker(sheet: Sheet): string | null {
  if (sheet.status === 'promoted' || sheet.promotedPersonId) {
    return `Factsheet ${sheet.id} was promoted to the tree and cannot change here; ${PROMOTED_HELP}.`;
  }
  if (sheet.status === 'merged') return `Factsheet ${sheet.id} is merged and can no longer change.`;
  return null;
}

async function loadSheets(db: FamilyDatabase, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<string, Sheet>();
  const rows = await db
    .select({
      id: factsheets.id, title: factsheets.title, status: factsheets.status,
      promotedPersonId: factsheets.promotedPersonId, createdThreadId: factsheets.createdThreadId,
    })
    .from(factsheets)
    .where(inArray(factsheets.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, r]));
}

function fail(errors: string[]): never {
  throw new McpToolError(`Nothing was changed. ${errors.length} problem${errors.length === 1 ? '' : 's'}:\n${errors.map((e) => `- ${e}`).join('\n')}`);
}

function afterWrite(sheetIds: Array<string | null | undefined>) {
  revalidateResearch();
  for (const id of new Set(sheetIds)) if (id) revalidateTag(`factsheet-${id}`, 'max');
}

// What the tool advertises. Loose on purpose: every problem is reported with
// its path by the checks below instead of the protocol layer stopping at the first.
const changeShape = z.object({
  fact_id: z.string().describe('Fact id (from add_facts, get_source or get_factsheet).'),
  confidence: z.string().optional().describe('high, medium or low.'),
  factsheet_id: z.string().optional().describe('Move the fact into this factsheet.'),
  unassign: z.boolean().optional().describe('true: take the fact out of its factsheet (the fact is kept).'),
  contested: z.boolean().optional().describe('true: mark the fact disputed (needs reason).'),
  quote: quoteArg,
  value: z.string().optional().describe('The corrected value, 1-500 characters (needs reason). The old value is kept in the history.'),
  reason: z.string().optional().describe('Why. Required with value and contested.'),
});

type Change = z.infer<typeof changeShape>;

export function registerResearchCorrectTools(server: McpServer) {
  server.registerTool(
    'update_facts',
    {
      title: 'Correct saved facts',
      description:
        `Correct up to ${MAX_CHANGES} saved facts in one call. Per change, give fact_id and any of: confidence (high/medium/low; high needs a quote, sent here or already stored on the fact); quote (the exact words of the fact's source, checked against its excerpt: only whitespace is ignored); factsheet_id (move the fact to that factsheet) or unassign: true (take it out of its factsheet; the fact stays); contested: true (mark it disputed, needs reason); value (the corrected wording, needs reason; the old value is kept in the thread timeline, or on the fact when it has no thread, and shown by get_source as corrections). ` +
        'All changes are checked first: if anything is wrong the reply lists every problem as changes[i] and nothing is changed; otherwise all are applied together. Facts that were promoted to the tree cannot change here (use update_person). Pass thread_id to log the work in a thread; otherwise the fact\'s own thread is used.',
      inputSchema: z.object({
        family: familyArg,
        thread_id: threadArg,
        changes: z.array(changeShape).min(1).max(MAX_CHANGES),
      }),
      annotations: EDIT,
    },
    runTool('update_facts', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      const errors: string[] = [];
      try {
        await assertThread(fam.db, input.thread_id);
      } catch (err) {
        if (err instanceof McpToolError) errors.push(`thread_id: ${err.message}`);
        else throw err;
      }

      // 1. Shape of every change.
      const seen = new Map<string, number>();
      input.changes.forEach((c: Change, i) => {
        const at = `changes[${i}]`;
        if (!c.fact_id?.trim()) errors.push(`${at}.fact_id: required.`);
        else if (seen.has(c.fact_id)) errors.push(`${at}.fact_id: ${c.fact_id} is already changed by changes[${seen.get(c.fact_id)}]; combine them into one change.`);
        else seen.set(c.fact_id, i);
        if (c.confidence !== undefined && !(CONFIDENCES as readonly string[]).includes(c.confidence)) {
          errors.push(`${at}.confidence: must be one of ${CONFIDENCES.join(', ')}.`);
        }
        if (c.value !== undefined && (c.value.trim().length < 1 || c.value.trim().length > 500)) errors.push(`${at}.value: must be 1-500 characters.`);
        if (c.value !== undefined && !c.reason?.trim()) errors.push(`${at}.reason: required when value changes (the old value goes into the history).`);
        if (c.contested === false) errors.push(`${at}.contested: only true is supported (mark disputed).`);
        if (c.contested === true && !c.reason?.trim()) errors.push(`${at}.reason: required when marking a fact disputed.`);
        if (c.factsheet_id !== undefined && c.unassign) errors.push(`${at}: give factsheet_id (move) or unassign, not both.`);
        if (c.factsheet_id !== undefined && !c.factsheet_id.trim()) errors.push(`${at}.factsheet_id: must not be empty.`);
        const hasOp = c.confidence !== undefined || c.quote !== undefined || c.factsheet_id !== undefined || c.unassign || c.contested !== undefined || c.value !== undefined;
        if (!hasOp) errors.push(`${at}: nothing to change; give confidence, quote, factsheet_id, unassign, contested or value.`);
      });

      // 2. Against the database.
      const factIds = [...seen.keys()];
      const facts = factIds.length ? await fam.db.select().from(researchFacts).where(inArray(researchFacts.id, factIds)).all() : [];
      const factById = new Map(facts.map((f) => [f.id, f]));
      const targetIds = input.changes.flatMap((c: Change) => (c.factsheet_id?.trim() ? [c.factsheet_id.trim()] : []));
      const sheets = await loadSheets(fam.db, [...facts.flatMap((f) => (f.factsheetId ? [f.factsheetId] : [])), ...targetIds]);
      const living = await livingPersonIds(fam.db, facts.flatMap((f) => (f.personId ? [f.personId] : [])));
      const sources = await loadSources(fam.db, facts.flatMap((f) => (f.researchItemId ? [f.researchItemId] : [])));
      input.changes.forEach((c: Change, i) => {
        const at = `changes[${i}]`;
        const fact = c.fact_id ? factById.get(c.fact_id) : undefined;
        if (c.fact_id && !fact) {
          errors.push(`${at}.fact_id: no fact ${c.fact_id}.`);
          return;
        }
        if (!fact) return;
        if (fact.personId && living.has(fact.personId)) errors.push(`${at}.fact_id: ${LIVING_REFUSAL}`);
        const own = fact.factsheetId ? sheets.get(fact.factsheetId) : undefined;
        const ownBlock = own ? factsheetBlocker(own) : null;
        if (ownBlock) errors.push(`${at}.fact_id: fact ${fact.id} belongs to a promoted factsheet; ${PROMOTED_HELP}.`);
        if (c.factsheet_id?.trim()) {
          const target = sheets.get(c.factsheet_id.trim());
          if (!target) errors.push(`${at}.factsheet_id: no factsheet ${c.factsheet_id}.`);
          else {
            const block = factsheetBlocker(target);
            if (block) errors.push(`${at}.factsheet_id: ${block}`);
            else if (target.status === 'dismissed') errors.push(`${at}.factsheet_id: factsheet ${target.id} is dismissed and can no longer change.`);
          }
        }
        if (c.quote !== undefined || (c.confidence === 'high' && fact.confidence !== 'high')) {
          errors.push(...quoteProblems(
            at,
            { quote: c.quote, confidence: c.confidence ?? fact.confidence, storedQuote: fact.quote },
            fact.researchItemId ? sources.get(fact.researchItemId) ?? null : null,
          ));
        }
        if (c.value !== undefined && fact.factType === 'sex' && !isSexValue(c.value)) {
          errors.push(`${at}.value: a sex fact's value must be M, F or U.`);
        }
        if (c.contested === true) {
          const blocker = disputeBlocker({ contested: fact.contested, confidence: c.confidence ?? fact.confidence });
          if (blocker) errors.push(`${at}.contested: ${disputeMessage(blocker)}`);
        }
      });
      if (errors.length > 0) fail(errors);

      // 3. Where each fact's history goes: the call's thread, else the thread that extracted the fact, else its factsheet's thread.
      const extracted = await fam.db
        .select({ factId: researchThreadEvents.researchFactId, threadId: researchThreadEvents.threadId })
        .from(researchThreadEvents)
        .where(and(
          inArray(researchThreadEvents.researchFactId, factIds),
          eq(researchThreadEvents.eventType, 'fact_extracted'),
          isNotNull(researchThreadEvents.threadId),
        ))
        .orderBy(asc(researchThreadEvents.occurredAt))
        .all();
      const extractedIn = new Map<string, string>();
      for (const e of extracted) if (!extractedIn.has(e.factId!)) extractedIn.set(e.factId!, e.threadId!);
      const threadOf = (factId: string, sheetId: string | null) =>
        input.thread_id ?? extractedIn.get(factId) ?? (sheetId ? sheets.get(sheetId)?.createdThreadId : null) ?? null;

      // 4. Write everything in one transaction. Events go in it too, so a
      // corrected value can never lose its history.
      const touched: Array<string | null> = [];
      await withFamilyTransaction(fam.db, async (tx) => {
        for (const c of input.changes as Change[]) {
          const fact = factById.get(c.fact_id)!;
          const threadId = threadOf(fact.id, fact.factsheetId);
          const set: Partial<typeof researchFacts.$inferInsert> = { updatedAt: new Date().toISOString() };
          const delta: Record<string, { from: unknown; to: unknown }> = {};
          if (c.confidence !== undefined && c.confidence !== fact.confidence) {
            set.confidence = c.confidence as (typeof CONFIDENCES)[number];
            delta.confidence = { from: fact.confidence, to: c.confidence };
          }
          let newSheetId = fact.factsheetId;
          if (c.factsheet_id?.trim() && c.factsheet_id.trim() !== fact.factsheetId) {
            newSheetId = c.factsheet_id.trim();
          } else if (c.unassign && fact.factsheetId) {
            newSheetId = null;
          }
          if (newSheetId !== fact.factsheetId) {
            set.factsheetId = newSheetId;
            delta.factsheetId = { from: fact.factsheetId, to: newSheetId };
          }
          if (c.quote !== undefined && c.quote.trim() !== fact.quote) {
            set.quote = c.quote.trim();
            delta.quote = { from: fact.quote, to: set.quote };
          }
          const newValue = c.value !== undefined ? (fact.factType === 'sex' ? c.value.trim().toUpperCase() : c.value.trim()) : undefined;
          if (newValue !== undefined && newValue !== fact.factValue) {
            set.factValue = newValue;
            if (DATE_FACT_TYPES.has(fact.factType)) set.factDateSort = parseDateToSort(newValue) ?? null;
          }
          await tx.update(researchFacts).set(set).where(eq(researchFacts.id, fact.id)).run();
          touched.push(fact.factsheetId, newSheetId);

          if (set.factValue !== undefined) {
            await recordEvent(tx, {
              threadId,
              eventType: 'note_added',
              actorId: caller.userId,
              researchFactId: fact.id,
              factsheetId: newSheetId ?? undefined,
              reason: c.reason!.trim(),
              payload: { via: 'mcp', kind: 'fact_corrected', factId: fact.id, oldValue: fact.factValue, newValue: set.factValue, reason: c.reason!.trim() },
            });
          }
          if (threadId && Object.keys(delta).length > 0) {
            await recordEvent(tx, {
              threadId,
              eventType: 'note_added',
              actorId: caller.userId,
              researchFactId: fact.id,
              factsheetId: newSheetId ?? undefined,
              reason: c.reason?.trim() || undefined,
              payload: { via: 'mcp', kind: 'fact_updated', factId: fact.id, changes: delta },
            });
          }
          if (c.contested === true) {
            await disputeFact(tx, { factId: fact.id, reason: c.reason!.trim(), actorId: caller.userId, threadId });
          }
        }
      });
      afterWrite(touched);

      const fresh = await fam.db.select().from(researchFacts).where(inArray(researchFacts.id, factIds)).all();
      const views = new Map((await factViews(fam.db, fresh)).map((v) => [v.id, v]));
      return { facts: (input.changes as Change[]).map((c) => views.get(c.fact_id)!) };
    }),
  );

  server.registerTool(
    'resolve_conflict',
    {
      title: 'Resolve a conflict between facts',
      description:
        'Decide a conflict inside one factsheet: accept_fact_id is the value you keep, reject_fact_ids are the disagreeing facts of the same type. Rejected facts stay in the database marked rejected (never deleted) and no longer block promotion. A reason is required and kept in the thread timeline (or on the factsheet when it has no thread). Not for promoted factsheets (use update_person).',
      inputSchema: z.object({
        family: familyArg,
        thread_id: threadArg,
        factsheet_id: z.string().min(1),
        accept_fact_id: z.string().min(1),
        reject_fact_ids: z.array(z.string().min(1)).min(1).max(20),
        reason: z.string().min(1).max(1000).describe('Why this value wins.'),
      }),
      annotations: EDIT,
    },
    runTool('resolve_conflict', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      const errors: string[] = [];
      if (input.thread_id) await assertThread(fam.db, input.thread_id);
      const reason = input.reason.trim();
      if (!reason) errors.push('reason: required.');
      const sheet = (await loadSheets(fam.db, [input.factsheet_id])).get(input.factsheet_id);
      if (!sheet) throw new McpToolError(`No factsheet ${input.factsheet_id}.`);
      const block = factsheetBlocker(sheet);
      if (block) throw new McpToolError(block);
      if (sheet.status === 'dismissed') throw new McpToolError(`Factsheet ${sheet.id} is dismissed and can no longer change.`);

      const rejects = [...new Set(input.reject_fact_ids)];
      if (rejects.includes(input.accept_fact_id)) errors.push('reject_fact_ids: must not include accept_fact_id.');
      const ids = [input.accept_fact_id, ...rejects.filter((r) => r !== input.accept_fact_id)];
      const facts = await fam.db.select().from(researchFacts).where(inArray(researchFacts.id, ids)).all();
      const byId = new Map(facts.map((f) => [f.id, f]));
      const accepted = byId.get(input.accept_fact_id);
      const living = await livingPersonIds(fam.db, facts.flatMap((f) => (f.personId ? [f.personId] : [])));
      for (const id of ids) {
        const f = byId.get(id);
        if (!f) errors.push(`${id}: no such fact.`);
        else if (f.factsheetId !== sheet.id) errors.push(`${id}: not a fact of factsheet ${sheet.id}.`);
        else if (accepted && f.factType !== accepted.factType) errors.push(`${id}: is a ${f.factType} fact, not ${accepted.factType}; a conflict is between facts of one type.`);
        if (f?.personId && living.has(f.personId)) errors.push(`${id}: ${LIVING_REFUSAL}`);
      }
      if (errors.length > 0) fail(errors);

      const threadId = input.thread_id ?? sheet.createdThreadId ?? null;
      await withFamilyTransaction(fam.db, async (tx) => {
        await resolveFactsheetConflict(tx, input.accept_fact_id, rejects);
        await recordEvent(tx, {
          threadId,
          eventType: 'conflict_resolved',
          actorId: caller.userId,
          factsheetId: sheet.id,
          researchFactId: input.accept_fact_id,
          reason,
          payload: { via: 'mcp', acceptedFactId: input.accept_fact_id, rejectedFactIds: rejects, factType: accepted!.factType },
        });
      });
      afterWrite([sheet.id]);
      return { factsheetId: sheet.id, accepted: input.accept_fact_id, rejected: rejects };
    }),
  );

  server.registerTool(
    'unlink_factsheets',
    {
      title: 'Remove a link between factsheets',
      description:
        'Remove a relationship link between two factsheets, by link_id (from get_factsheet) or by from_factsheet_id + to_factsheet_id + relationship. For parent_child, from is the parent; spouse, partner and sibling match in either direction. A reason is required and kept in the thread timeline (or on the factsheet when it has no thread). The facts are not touched.',
      inputSchema: z.object({
        family: familyArg,
        thread_id: threadArg,
        link_id: z.string().min(1).optional(),
        from_factsheet_id: z.string().min(1).optional(),
        to_factsheet_id: z.string().min(1).optional(),
        relationship: z.enum(['parent_child', 'spouse', 'partner', 'sibling']).optional(),
        reason: z.string().min(1).max(1000).describe('Why the link is wrong or no longer wanted.'),
      }),
      annotations: EDIT,
    },
    runTool('unlink_factsheets', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      if (input.thread_id) await assertThread(fam.db, input.thread_id);
      const reason = input.reason.trim();
      if (!reason) throw new McpToolError('reason: required.');

      let link;
      if (input.link_id) {
        link = await fam.db.select().from(factsheetLinks).where(eq(factsheetLinks.id, input.link_id)).get();
        if (!link) throw new McpToolError(`No factsheet link ${input.link_id}.`);
      } else {
        if (!input.from_factsheet_id || !input.to_factsheet_id || !input.relationship) {
          throw new McpToolError('Say which link: pass link_id, or from_factsheet_id, to_factsheet_id and relationship together.');
        }
        const candidates = await fam.db
          .select()
          .from(factsheetLinks)
          .where(and(
            eq(factsheetLinks.relationshipType, input.relationship),
            inArray(factsheetLinks.fromFactsheetId, [input.from_factsheet_id, input.to_factsheet_id]),
            inArray(factsheetLinks.toFactsheetId, [input.from_factsheet_id, input.to_factsheet_id]),
          ))
          .all();
        link = candidates.find((l) =>
          l.fromFactsheetId === input.from_factsheet_id && l.toFactsheetId === input.to_factsheet_id
          || (input.relationship !== 'parent_child' && l.fromFactsheetId === input.to_factsheet_id && l.toFactsheetId === input.from_factsheet_id));
        if (!link) throw new McpToolError(`No ${input.relationship} link from ${input.from_factsheet_id} to ${input.to_factsheet_id}.`);
      }

      const sheets = await loadSheets(fam.db, [link.fromFactsheetId, link.toFactsheetId]);
      const threadId = input.thread_id ?? sheets.get(link.fromFactsheetId)?.createdThreadId ?? sheets.get(link.toFactsheetId)?.createdThreadId ?? null;
      const found = link;
      await withFamilyTransaction(fam.db, async (tx) => {
        await deleteFactsheetLink(tx, found.id);
        await recordEvent(tx, {
          threadId,
          eventType: 'note_added',
          actorId: caller.userId,
          factsheetId: found.fromFactsheetId,
          reason,
          payload: {
            via: 'mcp', kind: 'factsheet_unlinked', linkId: found.id, from: found.fromFactsheetId, to: found.toFactsheetId,
            relationship: found.relationshipType, confidence: found.confidence,
          },
        });
      });
      afterWrite([found.fromFactsheetId, found.toFactsheetId]);
      revalidateTag('factsheet-links', 'max');
      return { removed: { linkId: found.id, from: found.fromFactsheetId, to: found.toFactsheetId, relationship: found.relationshipType } };
    }),
  );

  server.registerTool(
    'dismiss_factsheet',
    {
      title: 'Dismiss a factsheet',
      description:
        'Set a factsheet aside as not useful (a wrong match, a duplicate of another factsheet). Its facts and links stay in the database; the factsheet leaves the review lists. A reason is required and kept in the thread timeline (or on the factsheet when it has no thread). Promoted and merged factsheets cannot be dismissed (use update_person for the tree).',
      inputSchema: z.object({
        family: familyArg,
        thread_id: threadArg,
        factsheet_id: z.string().min(1),
        reason: z.string().min(1).max(1000),
      }),
      annotations: EDIT,
    },
    runTool('dismiss_factsheet', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research', 'research');
      if (input.thread_id) await assertThread(fam.db, input.thread_id);
      const reason = input.reason.trim();
      if (!reason) throw new McpToolError('reason: required.');
      const sheet = (await loadSheets(fam.db, [input.factsheet_id])).get(input.factsheet_id);
      if (!sheet) throw new McpToolError(`No factsheet ${input.factsheet_id}.`);
      const block = factsheetBlocker(sheet);
      if (block) throw new McpToolError(block);
      if (sheet.status === 'dismissed') throw new McpToolError(`Factsheet ${sheet.id} is already dismissed.`);

      const threadId = input.thread_id ?? sheet.createdThreadId ?? null;
      await withFamilyTransaction(fam.db, async (tx) => {
        await updateFactsheet(tx, sheet.id, { status: 'dismissed' });
        await recordEvent(tx, {
          threadId,
          eventType: 'note_added',
          actorId: caller.userId,
          factsheetId: sheet.id,
          reason,
          payload: { via: 'mcp', kind: 'factsheet_dismissed', previousStatus: sheet.status },
        });
      });
      afterWrite([sheet.id]);
      revalidateTag('inbox-count', 'max');
      return { factsheetId: sheet.id, status: 'dismissed' };
    }),
  );
}
