/**
 * Promoting a group whose relatives are partly in the tree, and undoing
 * promotions, on a real family database: full schema, foreign keys on, libSQL.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { createFactsheetLink, promoteFactsheetCluster, unmergeFactsheet, unmergeFactsheetCluster } from '@ancstra/research';
import { setupMcpFamily, seedToken, callTool } from '../mcp/harness';

const mcp = setupMcpFamily({ familyName: 'Relatives', tmpPrefix: 'ancstra-promote-relatives-' });
const all = (q: string) => mcp.familyDb.all<Record<string, unknown>>(sql.raw(q));
const n = async (q: string) => Number(Object.values((await all(q))[0])[0]);
const undo = { reason: 'wrong person', actorId: 'user-1' };

async function readySheet(t: string, name: string, birth: string) {
  const death = String(Number(birth) + 70);
  const source = await callTool(t, 'save_source', {
    title: `Register of ${name}`, url: `https://example.org/records/${name.replace(/\W/g, '')}`, excerpt: `${name}, born ${birth}, died ${death}`,
  });
  const facts = await callTool(t, 'add_facts', {
    source_id: source.data.sourceId,
    facts: [
      { type: 'name', value: name, confidence: 'medium' },
      { type: 'birth_date', value: birth, confidence: 'medium' },
      { type: 'death_date', value: death, confidence: 'medium' },
    ],
  });
  const sheet = await callTool(t, 'build_factsheet', { title: name, fact_ids: facts.data.factIds, ready: true });
  expect(sheet.isError).toBe(false);
  return sheet.data.factsheetId as string;
}
/** The way the app links: unlike the connector, also to someone already promoted. */
const parentOf = (from: string, to: string) =>
  createFactsheetLink(mcp.familyDb, { fromFactsheetId: from, toFactsheetId: to, relationshipType: 'parent_child' });

/** "Child: Parent, Parent" for every child link in the tree. */
const parents = async () =>
  (await all(`
    SELECT k.given_name AS child, GROUP_CONCAT(p.given_name) AS parents FROM children c
    JOIN person_names k ON k.person_id = c.person_id
    JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL
    JOIN person_names p ON p.person_id IN (f.partner1_id, f.partner2_id)
    GROUP BY c.id`)).map((r) => `${r.child}: ${String(r.parents).split(',').sort().join(', ')}`).sort();

describe('promotion next to people already in the tree', () => {
  it('undoes a person who was promoted alone', async () => {
    const t = await seedToken(mcp, ['research', 'promote']);
    const sheet = await readySheet(t, 'Agnes Lund', '1870');
    expect((await callTool(t, 'promote_factsheet', { factsheet_id: sheet, mode: 'create', reason: 'The user asked to add Agnes.' })).isError).toBe(false);

    const { deleted } = await unmergeFactsheet(mcp.familyDb, { factsheetId: sheet, ...undo });
    expect(deleted).toMatchObject({ persons: 1, names: 1, sources: 1, citations: 1 });
    expect(await n('SELECT COUNT(*) FROM persons')).toBe(0);
    expect(await all(`SELECT status, promoted_person_id AS person FROM factsheets WHERE id = '${sheet}'`)).toEqual([{ status: 'ready', person: null }]);
    expect(await n(`SELECT COUNT(*) FROM research_facts WHERE factsheet_id = '${sheet}' AND source_citation_id IS NULL`)).toBe(3);
    expect(await n(`SELECT COUNT(*) FROM research_thread_events WHERE event_type = 'factsheet_unmerged' AND factsheet_id = '${sheet}'`)).toBe(1);
  });

  it('links new relatives to the person in the tree, and undoing them keeps that person', async () => {
    const t = await seedToken(mcp, ['research', 'promote']);
    const [child, father, mother, grandmother] = [
      await readySheet(t, 'Bertil Moe', '1880'), await readySheet(t, 'Carl Moe', '1850'),
      await readySheet(t, 'Dagny Berg', '1855'), await readySheet(t, 'Edda Berg', '1830'),
    ];
    await parentOf(father, child);
    expect((await callTool(t, 'promote_factsheet', { factsheet_id: child, mode: 'cluster', reason: 'The user asked to add the family.' })).isError).toBe(false);
    expect(await parents()).toEqual(['Bertil: Carl']);

    await parentOf(mother, child);
    await parentOf(grandmother, mother);
    const result = await promoteFactsheetCluster(mcp.familyDb, mother, 'user-1');
    expect(result.personsCreated).toBe(2);
    expect(await parents()).toEqual(['Bertil: Carl, Dagny', 'Dagny: Edda']);
    expect(await n('SELECT COUNT(*) FROM persons')).toBe(4);
    expect(await n('SELECT COUNT(*) FROM person_summary')).toBe(4);
    expect(await n('SELECT MAX(depth) FROM ancestor_paths')).toBe(2);
    expect(await n(`SELECT s.parent_count FROM person_summary s JOIN factsheets f ON f.promoted_person_id = s.person_id WHERE f.id = '${child}'`)).toBe(2);

    await unmergeFactsheetCluster(mcp.familyDb, { factsheetId: mother, ...undo });
    expect(await parents()).toEqual(['Bertil: Carl']);
    expect(await n('SELECT COUNT(*) FROM persons')).toBe(2);
    expect(await n('SELECT MAX(depth) FROM ancestor_paths')).toBe(1);
    expect(await n(`SELECT s.parent_count FROM person_summary s JOIN factsheets f ON f.promoted_person_id = s.person_id WHERE f.id = '${child}'`)).toBe(1);
    expect(await n(`SELECT COUNT(*) FROM factsheets WHERE status = 'ready' AND id IN ('${mother}', '${grandmother}')`)).toBe(2);
  });
});
