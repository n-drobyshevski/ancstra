import { eq, desc, and, sql, type SQL } from 'drizzle-orm';
import { researchItems, researchItemPersons, scrapeJobs, withFamilyTransaction } from '@ancstra/db';
import type { Database, FamilyDatabase, ResearchItemStatus, SourceKind } from '@ancstra/db';
import { excerptHash } from './excerpt-hash';
import { likeAnyCase } from '../like';

/**
 * SELECT of (item_id, person_id) for everyone a saved record is about: linked
 * by hand, named by a fact read from it (directly or on a factsheet that is
 * now in the tree), or the person of the search that found it. Most records
 * are tied to people only through their facts.
 */
export const ITEM_PEOPLE: SQL = sql`
  SELECT research_item_id AS item_id, person_id FROM research_item_persons
  UNION
  SELECT research_item_id, person_id FROM research_facts WHERE research_item_id IS NOT NULL AND person_id IS NOT NULL
  UNION
  SELECT ip_f.research_item_id, ip_s.promoted_person_id FROM research_facts ip_f
    JOIN factsheets ip_s ON ip_s.id = ip_f.factsheet_id
    WHERE ip_f.research_item_id IS NOT NULL AND ip_s.promoted_person_id IS NOT NULL
  UNION
  SELECT research_item_id, person_id FROM search_attempts WHERE research_item_id IS NOT NULL
`;

/** People of each of the given items, without those deleted from the tree. */
export async function peopleOfItems(db: Database, itemIds: string[]): Promise<Map<string, string[]>> {
  if (itemIds.length === 0) return new Map();
  const rows = await db.all<{ item: string; person: string }>(sql`
    SELECT ip.item_id AS item, ip.person_id AS person FROM (${ITEM_PEOPLE}) ip
    JOIN persons p ON p.id = ip.person_id AND p.deleted_at IS NULL
    WHERE ip.item_id IN (SELECT value FROM json_each(${JSON.stringify(itemIds)}))
    ORDER BY ip.person_id
  `);
  const people = new Map<string, string[]>();
  for (const r of rows) people.set(r.item, [...(people.get(r.item) ?? []), r.person]);
  return people;
}

export interface CreateResearchItemInput {
  title: string;
  url?: string;
  snippet?: string;
  fullText?: string;
  /** Where on the page the excerpt is, e.g. "post #12". */
  locator?: string;
  /** primary | derivative | authored; omitted = unknown. */
  sourceKind?: SourceKind;
  /** The item whose document this one relies on (a reprint, an index of a register). */
  derivedFromItemId?: string;
  notes?: string;
  providerId?: string;
  providerRecordId?: string;
  discoveryMethod: 'search' | 'scrape' | 'paste_url' | 'paste_text' | 'ai_suggestion';
  searchQuery?: string;
  createdBy: string;
}

export interface ResearchItemFilters {
  personId?: string;
  createdBy?: string;
  status?: ResearchItemStatus;
  /** Only items that belong to this research thread (attached by an event, logged by a search, or its seed). */
  threadId?: string;
  /** Text search over title, excerpt and the values of facts read from the item. */
  q?: string;
  /** Only items nobody has read facts from, or that are not about anyone yet. */
  missing?: 'facts' | 'people';
  limit?: number;
  offset?: number;
}

export async function createResearchItem(db: Database, input: CreateResearchItemInput) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await db
    .insert(researchItems)
    .values({
      id,
      title: input.title,
      url: input.url ?? null,
      snippet: input.snippet ?? null,
      fullText: input.fullText ?? null,
      excerptHash: input.fullText ? excerptHash(input.fullText) : null,
      locator: input.locator ?? null,
      sourceKind: input.sourceKind ?? null,
      derivedFromItemId: input.derivedFromItemId ?? null,
      notes: input.notes ?? null,
      providerId: input.providerId ?? null,
      providerRecordId: input.providerRecordId ?? null,
      discoveryMethod: input.discoveryMethod,
      searchQuery: input.searchQuery ?? null,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const items = await db
    .select()
    .from(researchItems)
    .where(eq(researchItems.id, id))
    .all();

  const item = items[0];
  return { id: item.id, title: item.title, status: item.status, createdAt: item.createdAt };
}

export async function getResearchItem(db: Database, id: string) {
  const items = await db
    .select()
    .from(researchItems)
    .where(eq(researchItems.id, id))
    .all();

  const item = items[0];
  if (!item) return null;

  return { ...item, personIds: (await peopleOfItems(db, [id])).get(id) ?? [] };
}

export async function listResearchItems(db: Database, filters?: ResearchItemFilters) {
  const conditions = [];

  if (filters?.createdBy) {
    conditions.push(eq(researchItems.createdBy, filters.createdBy));
  }

  if (filters?.status) {
    conditions.push(eq(researchItems.status, filters.status));
  }

  if (filters?.personId) {
    conditions.push(sql`${researchItems.id} IN (SELECT item_id FROM (${ITEM_PEOPLE}) WHERE person_id = ${filters.personId})`);
  }

  if (filters?.threadId) {
    const t = filters.threadId;
    conditions.push(
      sql`(${researchItems.id} IN (SELECT research_item_id FROM research_thread_events WHERE thread_id = ${t} AND research_item_id IS NOT NULL)
        OR ${researchItems.id} IN (SELECT research_item_id FROM search_attempts WHERE thread_id = ${t} AND research_item_id IS NOT NULL)
        OR ${researchItems.id} IN (SELECT seed_research_item_id FROM research_threads WHERE id = ${t} AND seed_research_item_id IS NOT NULL))`,
    );
  }

  if (filters?.q?.trim()) {
    const q = filters.q;
    conditions.push(
      sql`(${likeAnyCase(sql`${researchItems.title}`, q)}
        OR ${likeAnyCase(sql`${researchItems.snippet}`, q)}
        OR ${likeAnyCase(sql`${researchItems.fullText}`, q)}
        OR ${researchItems.id} IN (SELECT research_item_id FROM research_facts WHERE ${likeAnyCase(sql`fact_value`, q)}))`,
    );
  }

  // Rejected facts count: somebody has read the record.
  if (filters?.missing === 'facts') {
    conditions.push(sql`${researchItems.id} NOT IN (SELECT research_item_id FROM research_facts WHERE research_item_id IS NOT NULL)`);
  }
  if (filters?.missing === 'people') {
    conditions.push(sql`${researchItems.id} NOT IN (SELECT item_id FROM (${ITEM_PEOPLE}))`);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  let query = db
    .select()
    .from(researchItems)
    .where(whereClause)
    .orderBy(desc(researchItems.createdAt), desc(researchItems.id))
    .$dynamic();
  if (filters?.limit !== undefined) query = query.limit(filters.limit).offset(filters.offset ?? 0);
  const items = await query.all();

  const people = await peopleOfItems(db, items.map((i) => i.id));
  return items.map((item) => ({ ...item, personIds: people.get(item.id) ?? [] }));
}

export async function updateResearchItemNotes(db: Database, id: string, notes: string) {
  await db.update(researchItems)
    .set({ notes, updatedAt: new Date().toISOString() })
    .where(eq(researchItems.id, id))
    .run();
}

/** Set how a source relates to its event and which source it relies on. `null` clears a value; `undefined` leaves it. The excerpt is never touched. */
export async function updateResearchItemEvidence(
  db: Database,
  id: string,
  data: { sourceKind?: SourceKind | null; derivedFromItemId?: string | null },
) {
  const set: Partial<typeof researchItems.$inferInsert> = { updatedAt: new Date().toISOString() };
  if (data.sourceKind !== undefined) set.sourceKind = data.sourceKind;
  if (data.derivedFromItemId !== undefined) set.derivedFromItemId = data.derivedFromItemId;
  await db.update(researchItems).set(set).where(eq(researchItems.id, id)).run();
}

export interface UpdateResearchItemContentInput {
  title?: string;
  snippet?: string | null;
  fullText?: string | null;
}

export async function updateResearchItemContent(
  db: Database,
  id: string,
  input: UpdateResearchItemContentInput
) {
  const fields: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (input.title !== undefined) fields.title = input.title;
  if (input.snippet !== undefined) fields.snippet = input.snippet;
  if (input.fullText !== undefined) {
    fields.fullText = input.fullText;
    fields.excerptHash = input.fullText ? excerptHash(input.fullText) : null;
  }

  await db.update(researchItems)
    .set(fields as any)
    .where(eq(researchItems.id, id))
    .run();
}

export async function tagPersonToItem(db: Database, itemId: string, personId: string) {
  await db.insert(researchItemPersons)
    .values({ researchItemId: itemId, personId })
    .onConflictDoNothing()
    .run();
}

export async function untagPersonFromItem(db: Database, itemId: string, personId: string) {
  await db.delete(researchItemPersons)
    .where(
      and(
        eq(researchItemPersons.researchItemId, itemId),
        eq(researchItemPersons.personId, personId)
      )
    )
    .run();
}

/** The record cannot go: facts were read from it, or other records rely on it. */
export class ResearchItemInUseError extends Error {
  constructor(public readonly facts: number, public readonly derived: number) {
    super(`Research item is in use: ${facts} facts, ${derived} records derived from it`);
    this.name = 'ResearchItemInUseError';
  }
}

/** Delete a saved record that nothing rests on. Its search log entries and thread events stay, without the link. */
export async function deleteResearchItem(db: Database, id: string) {
  await withFamilyTransaction(db as unknown as FamilyDatabase, async (tx) => {
    const [used] = await tx.all<{ facts: number; derived: number }>(sql`
      SELECT (SELECT COUNT(*) FROM research_facts WHERE research_item_id = ${id}) AS facts,
             (SELECT COUNT(*) FROM research_items WHERE derived_from_item_id = ${id}) AS derived
    `);
    if (used && (used.facts > 0 || used.derived > 0)) throw new ResearchItemInUseError(Number(used.facts), Number(used.derived));
    await tx.delete(scrapeJobs).where(eq(scrapeJobs.itemId, id)).run();
    await tx.delete(researchItems).where(eq(researchItems.id, id)).run();
  });
}
