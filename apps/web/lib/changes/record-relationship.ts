/**
 * Change batch for a proposed relationship accepted through the connector
 * (`accept_relationship`). Runs in the same transaction as the acceptance.
 *
 * Connecting two people can do more than add a row: a parent may fill the free
 * place in a family, a child may move to the family of the couple, a family
 * that only said "siblings" may go. So the families around the two are read
 * before and after, and every row that differs is recorded: new ones as
 * created, the others with the whole row as it was.
 */
import { sql } from 'drizzle-orm';
import { recordItems, startBatch, type BatchItem, type FamilyDatabase } from '@ancstra/db';
import { readRowsJson } from './restore-rows';

type Row = Awaited<ReturnType<typeof readRowsJson>>[number];

const LINK_TABLES = ['families', 'children', 'relationship_justifications'] as const;
type LinkRows = Record<(typeof LINK_TABLES)[number], Row[]>;

export interface RelationshipBefore {
  personIds: string[];
  links: LinkRows;
  factsheet: Row;
  facts: Row[];
}

const inSet = (ids: readonly unknown[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/** Every family the people are partners or children in, with all its child links. `also` keeps families that were dissolved meanwhile. */
async function linksOf(tx: FamilyDatabase, personIds: readonly string[], also: readonly unknown[] = []): Promise<LinkRows> {
  const people = inSet(personIds);
  const families = await readRowsJson(tx, 'families', sql`id IN ${inSet(also)} OR (deleted_at IS NULL AND (
    partner1_id IN ${people} OR partner2_id IN ${people} OR id IN (SELECT family_id FROM children WHERE person_id IN ${people})))`);
  const children = await readRowsJson(tx, 'children', sql`family_id IN ${inSet(families.map((f) => f.id))}`);
  return {
    families,
    children,
    // Deleting a child link deletes what was written to justify it.
    relationship_justifications: await readRowsJson(tx, 'relationship_justifications', sql`child_link_id IN ${inSet(children.map((c) => c.id))}`),
  };
}

/** Read before the relationship is added. */
export async function snapshotBeforeRelationship(tx: FamilyDatabase, factsheetId: string, personIds: string[]): Promise<RelationshipBefore> {
  const [factsheet] = await readRowsJson(tx, 'factsheets', sql`id = ${factsheetId}`);
  return {
    personIds,
    links: await linksOf(tx, personIds),
    factsheet: factsheet!,
    facts: await readRowsJson(tx, 'research_facts', sql`factsheet_id = ${factsheetId}`),
  };
}

export interface ParentOf {
  parentId: string;
  childId: string;
}

function parentsIn(links: LinkRows): Map<string, ParentOf> {
  const out = new Map<string, ParentOf>();
  const families = new Map(links.families.filter((f) => !f.deleted_at).map((f) => [f.id, f]));
  for (const { family_id, person_id } of links.children) {
    const family = families.get(family_id!);
    for (const parent of [family?.partner1_id, family?.partner2_id]) {
      if (parent) out.set(`${parent}|${person_id}`, { parentId: String(parent), childId: String(person_id) });
    }
  }
  return out;
}

/** Everyone in the families around the two people, the two included. */
export function peopleAround(before: RelationshipBefore): string[] {
  const { families, children } = before.links;
  const ids = [...before.personIds, ...families.flatMap((f) => [f.partner1_id, f.partner2_id]), ...children.map((c) => c.person_id)];
  return [...new Set(ids.filter((id) => id !== null).map(String))];
}

/**
 * Record what accepting changed. `newParents` is every parent somebody has now
 * and did not have before: a new sibling, for example, shares the parents.
 */
export async function recordRelationshipBatch(
  tx: FamilyDatabase,
  opts: { userId: string; tokenId: string; before: RelationshipBefore; summary: string },
): Promise<{ batchId: string; newParents: ParentOf[] }> {
  const { before } = opts;
  const after = await linksOf(tx, before.personIds, before.links.families.map((f) => f.id));

  const items: BatchItem[] = [];
  for (const tableName of LINK_TABLES) {
    const was = new Map(before.links[tableName].map((r) => [String(r.id), JSON.stringify(r)]));
    const is = new Map(after[tableName].map((r) => [String(r.id), JSON.stringify(r)]));
    for (const rowId of is.keys()) if (!was.has(rowId)) items.push({ tableName, rowId, action: 'created' });
    for (const [rowId, beforeJson] of was) {
      if (!is.has(rowId)) items.push({ tableName, rowId, action: 'deleted', beforeJson });
      else if (is.get(rowId) !== beforeJson) items.push({ tableName, rowId, action: 'updated', beforeJson });
    }
  }
  items.push({ tableName: 'factsheets', rowId: String(before.factsheet.id), action: 'updated', beforeJson: JSON.stringify(before.factsheet) });
  for (const fact of before.facts) {
    items.push({ tableName: 'research_facts', rowId: String(fact.id), action: 'updated', beforeJson: JSON.stringify(fact) });
  }

  // After the writes, so that a row changed later has a later `updated_at`.
  const batch = await startBatch(tx, { kind: 'relationship', createdBy: opts.userId, tokenId: opts.tokenId, summary: opts.summary });
  await recordItems(tx, batch.id, items);

  const known = parentsIn(before.links);
  return { batchId: batch.id, newParents: [...parentsIn(after)].flatMap(([key, pair]) => (known.has(key) ? [] : [pair])) };
}
