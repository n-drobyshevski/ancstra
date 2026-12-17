import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { factsheets, persons, researchFacts, researchItems } from '@ancstra/db';
import { executeProposeRelationship } from '@ancstra/ai';
import {
  assignFactToFactsheet,
  batchCreateFacts,
  checkDuplicates,
  createFactsheet,
  createFactsheetLink,
  createResearchItem,
  createThread,
  detectFactsheetConflicts,
  getFactsheet,
  isFactsheetPromotable,
  listFactsheetsWithCounts,
  listResearchItems,
  listThreads,
  getThreadsForPerson,
  tagPersonToItem,
  updateFactsheet,
  type CreateFactInput,
} from '@ancstra/research';
import { parseDateToSort } from '@ancstra/shared';
import type { FamilyDatabase } from '@ancstra/db';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { ADDITIVE, READ_ONLY, assertThread, familyArg, logThreadEvent, threadArg } from './shared';

const FACT_TYPES = [
  'name', 'birth_date', 'birth_place', 'death_date', 'death_place',
  'marriage_date', 'marriage_place', 'residence', 'occupation',
  'immigration', 'military_service', 'religion', 'ethnicity',
  'parent_name', 'spouse_name', 'sibling_name', 'child_name', 'other',
] as const satisfies readonly CreateFactInput['factType'][];

const DATE_FACT_TYPES = new Set<string>(['birth_date', 'death_date', 'marriage_date']);

const CONFIDENCE = z
  .enum(['high', 'medium', 'low'])
  .describe('high: the source states it directly and is near the event. medium: stated, but late or secondary. low: inferred or uncertain.');

async function assertPersons(db: FamilyDatabase, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const found = await db
    .select({ id: persons.id })
    .from(persons)
    .where(and(inArray(persons.id, unique), isNull(persons.deletedAt)))
    .all();
  const missing = unique.filter((id) => !found.some((r) => r.id === id));
  if (missing.length > 0) throw new McpToolError(`Unknown person id(s): ${missing.join(', ')}.`);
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

function revalidateResearch() {
  revalidateTag('factsheets-list', 'max');
  revalidateTag('factsheet-count', 'max');
  revalidateTag('factsheets', 'max');
  revalidateTag('threads-list', 'max');
}

export function registerResearchTools(server: McpServer) {
  server.registerTool(
    'list_research',
    {
      title: 'List saved research',
      description:
        'Sources (research items), factsheets and threads already saved in Ancstra. Check this before searching again so you build on earlier work instead of repeating it.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().optional().describe('Only research tied to this person.'),
        limit: z.number().int().min(1).max(100).default(30),
      }),
      annotations: READ_ONLY,
    },
    runTool('list_research', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const [items, sheets, threads] = await Promise.all([
        listResearchItems(fam.db, input.person_id ? { personId: input.person_id } : undefined),
        listFactsheetsWithCounts(fam.db, input.person_id ? { personId: input.person_id } : {}),
        input.person_id ? getThreadsForPerson(fam.db, input.person_id) : listThreads(fam.db, { status: 'active' }),
      ]);
      return {
        sources: items.slice(0, input.limit).map((i) => ({
          id: i.id, title: i.title, url: i.url, status: i.status, createdAt: i.createdAt,
        })),
        factsheets: sheets.slice(0, input.limit).map((f) => ({
          id: f.id, title: f.title, status: f.status, facts: f.factCount, conflicts: f.conflictCount, links: f.linkCount,
        })),
        threads: threads.slice(0, input.limit).map((t) => ({ id: t.id, title: t.title, status: t.status })),
      };
    }),
  );

  server.registerTool(
    'get_factsheet',
    {
      title: 'Get a factsheet',
      description:
        'A factsheet (working hypothesis about one person) with its facts, links to other factsheets, unresolved conflicts, likely duplicates already in the tree, and whether it can be promoted.',
      inputSchema: z.object({ family: familyArg, factsheet_id: z.string().min(1) }),
      annotations: READ_ONLY,
    },
    runTool('get_factsheet', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      const sheet = await getFactsheet(fam.db, input.factsheet_id);
      if (!sheet) throw new McpToolError(`No factsheet ${input.factsheet_id}.`);
      const [conflicts, duplicates, promotable] = await Promise.all([
        detectFactsheetConflicts(fam.db, sheet.id),
        checkDuplicates(fam.db, sheet.id),
        isFactsheetPromotable(fam.db, sheet.id),
      ]);
      return {
        id: sheet.id,
        title: sheet.title,
        status: sheet.status,
        notes: sheet.notes,
        promotedPersonId: sheet.promotedPersonId,
        facts: sheet.facts.map((f) => ({
          id: f.id, type: f.factType, value: f.factValue, confidence: f.confidence,
          accepted: f.accepted, sourceId: f.researchItemId,
        })),
        links: sheet.links.map((l) => ({
          id: l.id, from: l.fromFactsheetId, to: l.toFactsheetId, relationship: l.relationshipType, confidence: l.confidence,
        })),
        conflicts: conflicts.map((c) => ({ type: c.factType, values: c.facts.map((f) => ({ factId: f.id, value: f.factValue })) })),
        duplicates: duplicates.slice(0, 5),
        promotable: promotable.promotable,
        blockers: promotable.blockers,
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
      revalidateTag('threads-list', 'max');
      return { threadId: thread.id, title: thread.title };
    }),
  );

  server.registerTool(
    'save_source',
    {
      title: 'Save a source',
      description:
        'Save one page or record you relied on, with a verbatim excerpt of the passage that supports your claims. Every fact must point to a saved source. If the URL is already saved, its existing id is returned and nothing is duplicated.',
      inputSchema: z.object({
        family: familyArg,
        title: z.string().min(3).max(300).describe('What the record is, e.g. "1900 US Census, Cook County, IL, ED 1023, sheet 5A".'),
        url: z.url({ protocol: /^https?$/ }).max(2000),
        excerpt: z
          .string()
          .min(20)
          .max(20000)
          .describe('Exact text copied from the source (transcription for images). No paraphrase, no summary.'),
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

      const existing = await fam.db
        .select({ id: researchItems.id })
        .from(researchItems)
        .where(eq(researchItems.url, input.url))
        .get();
      const itemId = existing
        ? existing.id
        : (await createResearchItem(fam.db, {
            title: input.title.trim(),
            url: input.url,
            snippet: input.excerpt.slice(0, 300),
            fullText: input.excerpt,
            notes: input.notes,
            discoveryMethod: 'ai_suggestion',
            searchQuery: input.search_query,
            createdBy: caller.userId,
          })).id;

      for (const personId of new Set(input.person_ids ?? [])) {
        try {
          await tagPersonToItem(fam.db, itemId, personId);
        } catch {
          /* already tagged */
        }
      }
      if (!existing) {
        await logThreadEvent(fam.db, input.thread_id, {
          eventType: 'item_attached',
          actorId: caller.userId,
          researchItemId: itemId,
          payload: { via: 'mcp', url: input.url },
        });
      }
      return { sourceId: itemId, alreadySaved: Boolean(existing) };
    }),
  );

  server.registerTool(
    'add_facts',
    {
      title: 'Add facts from a source',
      description:
        'Record facts read from one saved source. One fact is one claim (a date, a place, a name, a relationship). Keep the source\'s own wording for dates and places ("abt 1852", "Wilno, Russian Empire"); do not normalise or guess. Use person_id when the fact is about someone already in the tree, factsheet_id when it belongs to a hypothesis.',
      inputSchema: z.object({
        family: familyArg,
        source_id: z.string().min(1).describe('Id from save_source.'),
        facts: z
          .array(
            z.object({
              type: z.enum(FACT_TYPES),
              value: z.string().min(1).max(500),
              confidence: CONFIDENCE,
              person_id: z.string().optional(),
              factsheet_id: z.string().optional(),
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
        .select({ id: researchItems.id })
        .from(researchItems)
        .where(eq(researchItems.id, input.source_id))
        .get();
      if (!source) throw new McpToolError(`No saved source ${input.source_id}; call save_source first.`);
      await assertPersons(fam.db, input.facts.flatMap((f) => (f.person_id ? [f.person_id] : [])));
      await assertFactsheets(fam.db, input.facts.flatMap((f) => (f.factsheet_id ? [f.factsheet_id] : [])));

      const created = await batchCreateFacts(
        fam.db,
        input.facts.map((f) => ({
          personId: f.person_id ?? null,
          factType: f.type,
          factValue: f.value.trim(),
          factDateSort: DATE_FACT_TYPES.has(f.type) ? parseDateToSort(f.value) ?? undefined : undefined,
          researchItemId: source.id,
          factsheetId: f.factsheet_id,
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
      revalidateResearch();
      return { factIds: created.map((f) => f.id) };
    }),
  );

  server.registerTool(
    'build_factsheet',
    {
      title: 'Create or extend a factsheet',
      description:
        'Group facts into a factsheet: one hypothesis about one person not yet (or not certainly) in the tree. Omit factsheet_id to create one (title required). Set ready=true when the evidence is complete; the user reviews ready factsheets and decides whether to promote them. Returns conflicts and likely duplicates in the tree.',
      inputSchema: z.object({
        family: familyArg,
        factsheet_id: z.string().optional(),
        title: z.string().min(2).max(200).optional().describe('Usually the person\'s name with a distinguishing detail, e.g. "Jan Nowak (b. abt 1850, Kraków)".'),
        fact_ids: z.array(z.string()).max(100).default([]),
        notes: z.string().max(4000).optional().describe('Reasoning: why these facts are the same person, what is still uncertain.'),
        ready: z.boolean().default(false),
        thread_id: threadArg,
      }),
      annotations: ADDITIVE,
    },
    runTool('build_factsheet', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');
      await assertThread(fam.db, input.thread_id);

      let factsheetId = input.factsheet_id;
      const isNew = !factsheetId;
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
      if (input.ready) await updateFactsheet(fam.db, factsheetId, { status: 'ready' });

      if (isNew) {
        await logThreadEvent(fam.db, input.thread_id, {
          eventType: 'factsheet_created',
          actorId: caller.userId,
          factsheetId,
          payload: { via: 'mcp' },
        });
      }
      revalidateResearch();
      revalidateTag(`factsheet-${factsheetId}`, 'max');

      const [conflicts, duplicates] = await Promise.all([
        detectFactsheetConflicts(fam.db, factsheetId),
        checkDuplicates(fam.db, factsheetId),
      ]);
      return {
        factsheetId,
        status: input.ready ? 'ready' : undefined,
        conflicts: conflicts.map((c) => ({ type: c.factType, values: c.facts.map((f) => f.factValue) })),
        duplicates: duplicates.slice(0, 5),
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
      revalidateResearch();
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
      revalidateResearch();
      return { factsheetId: result.factsheetId, status: result.status, message: result.message };
    }),
  );
}
