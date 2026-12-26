import { researchChanged } from '@/lib/cache/research-changed';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { FACT_SEX_VALUES, FACT_TYPES, SOURCE_KINDS, factsheets, researchItems, researchThreads } from '@ancstra/db';
import {
  analyzeFactsheet,
  checkDuplicates,
  createFactsheet,
  createFactsheetLink,
  createResearchItem,
  insertFactBatch,
  saveResearchExcerpt,
} from '@ancstra/research';
import { parseDateToSort } from '@ancstra/shared';
import { openFamily } from '../auth';
import { quoteProblems, loadSources } from './evidence';
import { idempotencyKeyArg, runIdempotent } from '../idempotency';
import { maskDuplicate } from '../privacy';
import { runTool } from '../tool-kit';
import { McpToolError } from '../auth';
import {
  CONFIDENCE, DATE_FACT_TYPES, FACT_TYPE_HELP, NAME_FORMAT_HELP, familyArg, isSexValue, logThreadEvent,
  threadArg,
} from './shared';

const MAX_PEOPLE = 50;
const MAX_LINKS = 200;
const LINK_TYPES = ['parent_child', 'spouse', 'sibling'] as const;

// What the tool advertises. Deliberately loose (plain strings): the real
// limits are checked by the strict schemas below so one call reports every
// problem with its path, instead of the protocol layer stopping at the first.
const inputShape = z.object({
  family: familyArg,
  thread_id: threadArg,
  source: z
    .object({
      id: z.string().optional().describe('Id of a source already saved with save_source. Use this alone, or give title + excerpt for a new one.'),
      title: z.string().optional().describe('New source: what the record is (3-300 characters).'),
      url: z.string().optional().describe('New source: http(s) URL of the page.'),
      excerpt: z.string().optional().describe('New source: exact text copied from the source (20-20000 characters). No paraphrase.'),
      locator: z.string().optional().describe('New source: where on the page the excerpt is (max 200).'),
      source_kind: z.string().optional().describe(`New source: ${SOURCE_KINDS.join(', ')}. Leave out when unknown (counts as derivative).`),
      derived_from_source_id: z.string().optional().describe('New source: id of the saved source this one relies on (a reprint or index of it).'),
    })
    .describe('The one document all people and facts come from.'),
  people: z
    .array(
      z.object({
        ref: z.string().describe('Your own short key for this person, unique in this call (e.g. "father"). Links use it.'),
        title: z.string().describe('Factsheet title, usually the name with a distinguishing detail, e.g. "Petr Testov (b. abt 1810)" (2-200 characters).'),
        facts: z
          .array(
            z.object({
              type: z.string().describe(`${FACT_TYPE_HELP} One of: ${FACT_TYPES.join(', ')}.`),
              value: z.string().describe('The source\'s own wording (1-500 characters).'),
              confidence: z.string().describe('high, medium or low. high needs a quote.'),
              quote: z.string().optional().describe('The exact words of the source that state this fact (max 2000). Whitespace is ignored when checked against the excerpt; everything else must match. Required for high.'),
            }),
          )
          .describe('1-50 facts read from the source about this person.'),
        notes: z.string().optional().describe('Why these facts are one person, what is uncertain (max 4000).'),
      }),
    )
    .describe(`1-${MAX_PEOPLE} people.`),
  links: z
    .array(
      z.object({
        from_ref: z.string(),
        to_ref: z.string(),
        type: z.string().describe('parent_child (from_ref is the parent, to_ref the child), spouse or sibling.'),
        confidence: z.string().describe('high, medium or low.'),
      }),
    )
    .default([])
    .describe(`Relationships between the people above, by ref (max ${MAX_LINKS}).`),
  idempotency_key: z.string().min(1).max(200).optional().describe(idempotencyKeyArg.description),
});

const factSchema = z
  .object({
    type: z.enum(FACT_TYPES),
    value: z.string().min(1).max(500),
    confidence: CONFIDENCE,
    quote: z.string().max(2000).optional(),
  })
  .refine((f) => f.type !== 'sex' || isSexValue(f.value), {
    message: `A sex fact's value must be one of ${FACT_SEX_VALUES.join(', ')}.`,
    path: ['value'],
  });

const strictSchema = z.object({
  people: z
    .array(
      z.object({
        ref: z.string().trim().min(1).max(64),
        title: z.string().min(2).max(200),
        facts: z.array(factSchema).min(1).max(50),
        notes: z.string().max(4000).optional(),
      }),
    )
    .min(1)
    .max(MAX_PEOPLE),
  links: z
    .array(
      z.object({
        from_ref: z.string().min(1),
        to_ref: z.string().min(1),
        type: z.enum(LINK_TYPES),
        confidence: CONFIDENCE,
      }),
    )
    .max(MAX_LINKS),
});

type Input = z.infer<typeof inputShape>;

function fmtPath(path: ReadonlyArray<PropertyKey>): string {
  return path.reduce<string>((acc, p) => (typeof p === 'number' ? `${acc}[${p}]` : acc ? `${acc}.${String(p)}` : String(p)), '');
}

/** Every problem in the input, each prefixed with its path. Pure: no database. */
export function validateGroupInput(input: Pick<Input, 'source' | 'people' | 'links'>): string[] {
  const errors: string[] = [];

  const parsed = strictSchema.safeParse({ people: input.people, links: input.links });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) errors.push(`${fmtPath(issue.path)}: ${issue.message}`);
  }

  const s = input.source;
  if (s.id !== undefined) {
    if (s.id.trim() === '') errors.push('source.id: must not be empty.');
    for (const k of ['title', 'url', 'excerpt', 'locator', 'source_kind', 'derived_from_source_id'] as const) {
      if (s[k] !== undefined) errors.push(`source.${k}: give either source.id or a new source (title + excerpt), not both.`);
    }
  } else {
    const t = z.object({
      title: z.string().min(3).max(300),
      url: z.url({ protocol: /^https?$/ }).max(2000).optional(),
      excerpt: z.string().min(20).max(20000),
      locator: z.string().max(200).optional(),
      source_kind: z.enum(SOURCE_KINDS).optional(),
      derived_from_source_id: z.string().min(1).optional(),
    }).safeParse({ title: s.title, url: s.url, excerpt: s.excerpt, locator: s.locator, source_kind: s.source_kind, derived_from_source_id: s.derived_from_source_id });
    if (!t.success) {
      for (const issue of t.error.issues) {
        const k = fmtPath(issue.path);
        errors.push(`source.${k}: ${issue.message}${issue.code === 'invalid_type' ? ' (required unless source.id is given)' : ''}`);
      }
    }
  }

  // Quotes against the new excerpt; a source given by id is checked against its stored text by the caller.
  if (s.id === undefined && typeof s.excerpt === 'string') {
    input.people.forEach((p, i) => {
      (p.facts ?? []).forEach((f, j) => {
        if (typeof f?.quote !== 'string' && f?.confidence !== 'high') return;
        errors.push(...quoteProblems(`people[${i}].facts[${j}]`, { quote: typeof f.quote === 'string' ? f.quote : undefined, confidence: f.confidence }, { id: 'source', fullText: s.excerpt ?? null }));
      });
    });
  }

  // Refs.
  const firstIndex = new Map<string, number>();
  input.people.forEach((p, i) => {
    if (typeof p.ref !== 'string' || p.ref.trim() === '') return;
    const ref = p.ref.trim();
    const earlier = firstIndex.get(ref);
    if (earlier !== undefined) errors.push(`people[${i}].ref: duplicate ref "${ref}" (already used by people[${earlier}]).`);
    else firstIndex.set(ref, i);
  });

  // Links.
  const seenLink = new Map<string, number>();
  const parentOf = new Map<string, Array<{ child: string; link: number }>>();
  input.links.forEach((l, i) => {
    let ok = true;
    for (const side of ['from_ref', 'to_ref'] as const) {
      if (!firstIndex.has(l[side]?.trim?.() ?? '')) {
        errors.push(`links[${i}].${side}: unknown ref "${l[side]}" (not in people).`);
        ok = false;
      }
    }
    if (!ok) return;
    const from = l.from_ref.trim();
    const to = l.to_ref.trim();
    if (from === to) {
      errors.push(
        l.type === 'parent_child'
          ? `links[${i}]: "${from}" cannot be their own parent.`
          : `links[${i}]: "${from}" cannot be linked to themselves.`,
      );
      return;
    }
    const key = l.type === 'parent_child' ? `pc|${from}|${to}` : `${l.type}|${[from, to].sort().join('|')}`;
    const earlier = seenLink.get(key);
    if (earlier !== undefined) {
      errors.push(`links[${i}]: duplicate of links[${earlier}] (${l.type} between "${from}" and "${to}").`);
      return;
    }
    seenLink.set(key, i);
    if (l.type === 'parent_child') {
      const list = parentOf.get(from) ?? [];
      list.push({ child: to, link: i });
      parentOf.set(from, list);
    }
  });

  // Parent cycles: DFS over parent -> child edges; each cycle is reported at its closing link.
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (node: string) => {
    state.set(node, 1);
    stack.push(node);
    for (const { child, link } of parentOf.get(node) ?? []) {
      if (state.get(child) === 1) {
        const loop = [...stack.slice(stack.indexOf(child)), child];
        errors.push(`links[${link}]: parent_child links form a cycle (${loop.join(' → ')}); nobody can be their own ancestor.`);
      } else if (!state.has(child)) {
        visit(child);
      }
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const node of parentOf.keys()) if (!state.has(node)) visit(node);

  return errors;
}

export function registerFamilyGroupTool(server: McpServer) {
  server.registerTool(
    'save_family_group',
    {
      title: 'Save a family group from one source',
      description:
        'Save everything one document says about a group of related people in one call: the source, each person as a factsheet, their facts and the family links between them. Use it when a single record lists several people: a census or revision-list household, a family list, a metric (birth/marriage/death) record naming the parents. It never changes the tree; the factsheets stay drafts for the user to review. ' +
        'Give each person a ref of your own (e.g. "father"); links refer to people by ref. For parent_child, from_ref is the parent and to_ref the child; spouse and sibling have no direction. A person needs at least one fact; put names, sex, dates and places each in their own fact, in the source\'s own wording. ' + NAME_FORMAT_HELP + ' ' +
        'All input is checked first: if anything is wrong (duplicate or unknown refs, a person linked to themselves, parent cycles, bad sex values, invalid facts) the reply lists every problem with its path, e.g. people[3].ref or links[2], and nothing is saved. Otherwise everything is saved in one transaction or not at all. ' +
        'The source is either {id} of one saved earlier, or {title, url?, excerpt, locator?, source_kind?, derived_from_source_id?} for a new one; an excerpt of a URL that was already saved is reused, not duplicated (and keeps its kind). Each fact may carry a quote (exact words of the excerpt, whitespace ignored); a fact with confidence "high" must have one. ' +
        'Pass idempotency_key to make retries safe: the same key with the same input returns the first result and writes nothing; the same key with different input is an error. Keys live in the family database for 7 days per account and tool. Without a key, repeating the call saves a second copy of the people, facts and links. ' +
        'Returns sourceId, sourceStatus (created, added_excerpt or exists), people [{ref, factsheetId, factIds}], links [{from_ref, to_ref, linkId}], conflicts (facts of one person that really disagree) and lookAlikes (people in the tree who may be the same; living people appear as id and score only).',
      inputSchema: inputShape,
      annotations: {
        title: 'Save a family group from one source',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    runTool('save_family_group', async (input: Input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'ai:research');

      const errors = validateGroupInput(input);
      if (input.thread_id) {
        const thread = await fam.db.select({ id: researchThreads.id }).from(researchThreads).where(eq(researchThreads.id, input.thread_id)).get();
        if (!thread) errors.push(`thread_id: no research thread ${input.thread_id}.`);
      }
      if (input.source.id && errors.every((e) => !e.startsWith('source.'))) {
        const found = await fam.db.select({ id: researchItems.id, fullText: researchItems.fullText }).from(researchItems).where(eq(researchItems.id, input.source.id)).get();
        if (!found) errors.push(`source.id: no saved source ${input.source.id}; call save_source first or give title + excerpt.`);
        else {
          input.people.forEach((p, i) => {
            (p.facts ?? []).forEach((f, j) => {
              if (typeof f?.quote !== 'string' && f?.confidence !== 'high') return;
              errors.push(...quoteProblems(`people[${i}].facts[${j}]`, { quote: typeof f.quote === 'string' ? f.quote : undefined, confidence: f.confidence }, found));
            });
          });
        }
      }
      if (input.source.derived_from_source_id && errors.every((e) => !e.startsWith('source.derived_from_source_id'))) {
        if (!(await loadSources(fam.db, [input.source.derived_from_source_id])).size) {
          errors.push(`source.derived_from_source_id: no saved source ${input.source.derived_from_source_id}.`);
        }
      }
      if (errors.length > 0) {
        throw new McpToolError(`Nothing was saved. ${errors.length} problem${errors.length === 1 ? '' : 's'}:\n${errors.map((e) => `- ${e}`).join('\n')}`);
      }

      const { idempotency_key: key, family: _family, ...request } = input;
      void _family;
      const { result, replayed } = await runIdempotent({
        db: fam.db,
        userId: caller.userId,
        tool: 'save_family_group',
        key,
        request,
        write: async (tx) => {
          // Source: reuse or create.
          let sourceId: string;
          let sourceStatus: 'created' | 'added_excerpt' | 'exists';
          const s = input.source;
          if (s.id) {
            sourceId = s.id;
            sourceStatus = 'exists';
          } else if (s.url) {
            const saved = await saveResearchExcerpt(tx, {
              title: s.title!.trim(),
              url: s.url,
              snippet: s.excerpt!.slice(0, 300),
              fullText: s.excerpt!,
              locator: s.locator?.trim() || undefined,
              sourceKind: s.source_kind as (typeof SOURCE_KINDS)[number] | undefined,
              derivedFromItemId: s.derived_from_source_id,
              discoveryMethod: 'ai_suggestion',
              createdBy: caller.userId,
            });
            sourceId = saved.id;
            sourceStatus = saved.status;
          } else {
            const created = await createResearchItem(tx, {
              title: s.title!.trim(),
              snippet: s.excerpt!.slice(0, 300),
              fullText: s.excerpt!,
              locator: s.locator?.trim() || undefined,
              sourceKind: s.source_kind as (typeof SOURCE_KINDS)[number] | undefined,
              derivedFromItemId: s.derived_from_source_id,
              discoveryMethod: 'ai_suggestion',
              createdBy: caller.userId,
            });
            sourceId = created.id;
            sourceStatus = 'created';
          }

          // Factsheets, in input order.
          const sheetIds = new Map<string, string>();
          for (const p of input.people) {
            const sheet = await createFactsheet(tx, { title: p.title.trim(), notes: p.notes, createdBy: caller.userId });
            sheetIds.set(p.ref.trim(), sheet.id);
            if (input.thread_id) {
              await tx.update(factsheets).set({ createdThreadId: input.thread_id }).where(eq(factsheets.id, sheet.id)).run();
            }
          }

          // All facts in one batch; the rows come back in input order.
          const flat = input.people.flatMap((p) =>
            p.facts.map((f) => ({
              personRef: p.ref.trim(),
              input: {
                personId: null,
                factType: f.type as (typeof FACT_TYPES)[number],
                factValue: f.type === 'sex' ? f.value.trim().toUpperCase() : f.value.trim(),
                factDateSort: DATE_FACT_TYPES.has(f.type) ? parseDateToSort(f.value) ?? undefined : undefined,
                researchItemId: sourceId,
                factsheetId: sheetIds.get(p.ref.trim()),
                quote: f.quote?.trim(),
                confidence: f.confidence as 'high' | 'medium' | 'low',
                provenance: 'derived' as const,
                extractionMethod: 'ai_extracted' as const,
              },
            })),
          );
          const stored = await insertFactBatch(tx, flat.map((f) => f.input));
          const factIdsByRef = new Map<string, string[]>();
          flat.forEach((f, i) => factIdsByRef.set(f.personRef, [...(factIdsByRef.get(f.personRef) ?? []), stored[i].id]));

          // Links. parent_child: from = parent, to = child (as in link_factsheets).
          const links: Array<{ from_ref: string; to_ref: string; linkId: string }> = [];
          for (const l of input.links) {
            const link = await createFactsheetLink(tx, {
              fromFactsheetId: sheetIds.get(l.from_ref.trim())!,
              toFactsheetId: sheetIds.get(l.to_ref.trim())!,
              relationshipType: l.type as (typeof LINK_TYPES)[number],
              confidence: l.confidence as 'high' | 'medium' | 'low',
            });
            links.push({ from_ref: l.from_ref, to_ref: l.to_ref, linkId: link.id });
          }

          // Review: conflicts and look-alikes, per person.
          const conflicts: Array<{ ref: string; type: string; values: Array<{ factId: string; value: string }> }> = [];
          const lookAlikes: Array<{ ref: string; matches: ReturnType<typeof maskDuplicate>[] }> = [];
          for (const p of input.people) {
            const ref = p.ref.trim();
            const id = sheetIds.get(ref)!;
            const analysis = await analyzeFactsheet(tx, id);
            for (const c of analysis.conflicts) {
              conflicts.push({ ref, type: c.factType, values: c.facts.map((f) => ({ factId: f.id, value: f.factValue })) });
            }
            const dups = await checkDuplicates(tx, id);
            if (dups.length > 0) lookAlikes.push({ ref, matches: dups.slice(0, 5).map(maskDuplicate) });
          }

          return {
            sourceId,
            sourceStatus,
            people: input.people.map((p) => ({
              ref: p.ref.trim(),
              factsheetId: sheetIds.get(p.ref.trim())!,
              factIds: factIdsByRef.get(p.ref.trim()) ?? [],
            })),
            links,
            conflicts,
            lookAlikes,
          };
        },
      });

      if (!replayed) {
        // One event for the whole step, after the commit: events are a log and never undo the save.
        await logThreadEvent(fam.db, input.thread_id, {
          eventType: 'note_added',
          actorId: caller.userId,
          researchItemId: result.sourceId,
          reason: `save_family_group: ${result.people.length} people, ${result.links.length} links`,
          payload: { via: 'mcp', tool: 'save_family_group', factsheetIds: result.people.map((p) => p.factsheetId) },
        });
        researchChanged();
      }
      return result;
    }),
  );
}
