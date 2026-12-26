/**
 * promote_factsheet records a change batch (create and cluster); undo_batch
 * takes it back and puts the factsheet and its facts as they were.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, seedToken, callTool } from './harness';

const mcp = setupMcpFamily({ familyName: 'Promoters', tmpPrefix: 'ancstra-mcp-promotion-batch-' });
const all = (q: string) => mcp.familyDb.all<Record<string, any>>(sql.raw(q));
const n = async (q: string) => Number(Object.values((await all(q))[0])[0]);

const token = () => seedToken(mcp, ['research', 'promote', 'tree:edit']);

async function readySheet(t: string, name: string, birth: string, threadId?: string) {
  const source = await callTool(t, 'save_source', {
    title: `Register of ${name}`, url: `https://example.org/records/${name.replace(/\W/g, '')}-${Math.random().toString(36).slice(2)}`,
    excerpt: `${name}, born ${birth}, died 1950`,
  });
  const facts = await callTool(t, 'add_facts', {
    source_id: source.data.sourceId,
    facts: [
      { type: 'name', value: name, confidence: 'medium' },
      { type: 'birth_date', value: birth, confidence: 'medium' },
      { type: 'death_date', value: '1950', confidence: 'medium' },
    ],
  });
  const sheet = await callTool(t, 'build_factsheet', { title: name, fact_ids: facts.data.factIds, ready: true, thread_id: threadId });
  expect(sheet.isError).toBe(false);
  return sheet.data.factsheetId as string;
}

describe('promotion batches', () => {
  it('records a created person, and undo_batch takes it back and restores the factsheet', async () => {
    const t = await token();
    const thread = await callTool(t, 'start_thread', { title: 'Who was Quentin Brandt?' });
    const sheet = await readySheet(t, 'Quentin Brandt', '1880', thread.data.threadId);
    const before = (await all(`SELECT status, promoted_person_id FROM factsheets WHERE id = '${sheet}'`))[0];
    expect(before).toMatchObject({ status: 'ready', promoted_person_id: null });

    const promoted = await callTool(t, 'promote_factsheet', {
      factsheet_id: sheet, mode: 'create', thread_id: thread.data.threadId, reason: 'The user asked to add Quentin to the tree.',
    });
    expect(promoted.isError).toBe(false);
    const [personId] = promoted.data.personIds as string[];
    const batchId = promoted.data.batchId as string;
    expect(batchId).toBeTruthy();

    const tables = (await all(`SELECT table_name, action, COUNT(*) AS c FROM change_batch_items WHERE batch_id = '${batchId}' GROUP BY table_name, action`))
      .map((r) => `${r.table_name}:${r.action}:${r.c}`).sort();
    expect(tables).toEqual(expect.arrayContaining([
      'persons:created:1', 'person_names:created:1', 'factsheets:updated:1',
    ]));
    expect(tables.some((x) => x.startsWith('events:created:'))).toBe(true);
    expect(tables.some((x) => x.startsWith('research_thread_events:created:'))).toBe(true);
    expect(await n(`SELECT COUNT(*) FROM persons WHERE id = '${personId}' AND deleted_at IS NULL`)).toBe(1);

    const undone = await callTool(t, 'undo_batch', { batch_id: batchId });
    expect(undone.isError).toBe(false);
    expect(undone.data.removed.persons).toBe(1);
    expect(undone.data.restored ?? 0).toBeGreaterThanOrEqual(0);
    expect(await n(`SELECT COUNT(*) FROM persons WHERE id = '${personId}' AND deleted_at IS NULL`)).toBe(0);
    expect(await n(`SELECT COUNT(*) FROM person_summary WHERE person_id = '${personId}'`)).toBe(0);
    const after = (await all(`SELECT status, promoted_person_id, promoted_at FROM factsheets WHERE id = '${sheet}'`))[0];
    expect(after).toMatchObject({ status: 'ready', promoted_person_id: null, promoted_at: null });
    expect(await n(`SELECT COUNT(*) FROM research_facts WHERE factsheet_id = '${sheet}' AND source_citation_id IS NOT NULL`)).toBe(0);
    // the earlier state of what was removed is kept
    const undoBatch = (await all(`SELECT id FROM change_batches WHERE undoes_batch_id = '${batchId}'`))[0];
    expect(await n(`SELECT COUNT(*) FROM change_batch_items WHERE batch_id = '${undoBatch.id}' AND table_name = 'persons'`)).toBe(1);

    // the factsheet can be promoted again
    const again = await callTool(t, 'promote_factsheet', { factsheet_id: sheet, mode: 'create', reason: 'The user asked to add Quentin again.' });
    expect(again.isError).toBe(false);
  });

  it('records a cluster with its family and child links, and undoes all of it', async () => {
    const t = await token();
    const father = await readySheet(t, 'Rupert Salm', '1850');
    const child = await readySheet(t, 'Sigrid Salm', '1880');
    const link = await callTool(t, 'link_factsheets', { from_factsheet_id: father, to_factsheet_id: child, relationship: 'parent_child', confidence: 'medium' });
    expect(link.isError).toBe(false);

    const promoted = await callTool(t, 'promote_factsheet', { factsheet_id: father, mode: 'cluster', reason: 'The user asked to add the family to the tree.' });
    expect(promoted.isError).toBe(false);
    expect(promoted.data.personIds).toHaveLength(2);
    const batchId = promoted.data.batchId as string;
    expect(await n(`SELECT COUNT(*) FROM change_batch_items WHERE batch_id = '${batchId}' AND table_name = 'families'`)).toBe(1);
    expect(await n(`SELECT COUNT(*) FROM change_batch_items WHERE batch_id = '${batchId}' AND table_name = 'children'`)).toBe(1);
    expect(await n('SELECT COUNT(*) FROM families WHERE deleted_at IS NULL')).toBe(1);

    const undone = await callTool(t, 'undo_batch', { batch_id: batchId });
    expect(undone.isError).toBe(false);
    expect(undone.data.removed).toEqual({ persons: 2, families: 1, childLinks: 1 });
    expect(await n('SELECT COUNT(*) FROM families WHERE deleted_at IS NULL')).toBe(0);
    expect(await n('SELECT COUNT(*) FROM children')).toBe(0);
    expect((await all(`SELECT status FROM factsheets WHERE id IN ('${father}', '${child}')`)).map((r) => r.status)).toEqual(['ready', 'ready']);
  });

  it('adds two marriages with each child under its own parents, and undoes all of it', async () => {
    const t = await token();
    const [father, first, second, elder, younger] = [
      await readySheet(t, 'Viktor Hain', '1850'), await readySheet(t, 'Wilma Orth', '1852'), await readySheet(t, 'Xenia Pohl', '1860'),
      await readySheet(t, 'Yorick Hain', '1875'), await readySheet(t, 'Zelda Hain', '1890'),
    ];
    for (const [from, relationship, to] of [
      [father, 'spouse', first], [father, 'spouse', second],
      [father, 'parent_child', elder], [first, 'parent_child', elder],
      [father, 'parent_child', younger], [second, 'parent_child', younger],
    ]) {
      const link = await callTool(t, 'link_factsheets', { from_factsheet_id: from, to_factsheet_id: to, relationship, confidence: 'medium' });
      expect(link.isError).toBe(false);
    }
    const promoted = await callTool(t, 'promote_factsheet', { factsheet_id: younger, mode: 'cluster', reason: 'The user asked to add the family to the tree.' });
    expect(promoted.isError).toBe(false);
    expect(promoted.data.personIds).toHaveLength(5);

    const ids = (promoted.data.personIds as string[]).map((id) => `'${id}'`).join(',');
    const parents = await all(`
      SELECT k.given_name AS child, GROUP_CONCAT(p.given_name) AS parents FROM children c
      JOIN person_names k ON k.person_id = c.person_id
      JOIN families f ON f.id = c.family_id
      JOIN person_names p ON p.person_id IN (f.partner1_id, f.partner2_id)
      WHERE c.person_id IN (${ids}) GROUP BY c.id`);
    expect(parents.map((r) => `${r.child}: ${String(r.parents).split(',').sort().join(', ')}`).sort()).toEqual(['Yorick: Viktor, Wilma', 'Zelda: Viktor, Xenia']);
    // the lists and the duplicate check know them
    expect(await n(`SELECT COUNT(*) FROM person_summary WHERE person_id IN (${ids})`)).toBe(5);
    expect(await n(`SELECT COUNT(*) FROM ancestor_paths WHERE depth = 1 AND descendant_id IN (${ids})`)).toBe(4);

    const undone = await callTool(t, 'undo_batch', { batch_id: promoted.data.batchId });
    expect(undone.isError).toBe(false);
    expect(undone.data.removed).toEqual({ persons: 5, families: 2, childLinks: 2 });
    expect(await n(`SELECT COUNT(*) FROM person_summary WHERE person_id IN (${ids})`)).toBe(0);
    expect(await n(`SELECT COUNT(*) FROM ancestor_paths WHERE descendant_id IN (${ids})`)).toBe(0);
  });

  it('undoes the family of siblings whose parents are unknown', async () => {
    const t = await token();
    const [elder, younger] = [await readySheet(t, 'Hedda Ravn', '1880'), await readySheet(t, 'Ivar Ravn', '1884')];
    await callTool(t, 'link_factsheets', { from_factsheet_id: elder, to_factsheet_id: younger, relationship: 'sibling', confidence: 'medium' });
    const families = await n('SELECT COUNT(*) FROM families WHERE deleted_at IS NULL');

    const promoted = await callTool(t, 'promote_factsheet', { factsheet_id: elder, mode: 'cluster', reason: 'The user asked to add the family to the tree.' });
    expect(promoted.isError).toBe(false);
    expect(await n('SELECT COUNT(*) FROM families WHERE deleted_at IS NULL')).toBe(families + 1);

    const undone = await callTool(t, 'undo_batch', { batch_id: promoted.data.batchId });
    expect(undone.data.removed).toEqual({ persons: 2, families: 1, childLinks: 2 });
    expect(await n('SELECT COUNT(*) FROM families WHERE deleted_at IS NULL')).toBe(families);
  });

  it('names the child with too many parents instead of failing', async () => {
    const t = await token();
    const child = await readySheet(t, 'Arno Quist', '1880');
    const people = await n('SELECT COUNT(*) FROM persons');
    for (const [name, birth] of [['Bruno Quist', '1850'], ['Clara Rehm', '1852'], ['Dora Stahl', '1854']]) {
      await callTool(t, 'link_factsheets', { from_factsheet_id: await readySheet(t, name, birth), to_factsheet_id: child, relationship: 'parent_child', confidence: 'low' });
    }
    const res = await callTool(t, 'promote_factsheet', { factsheet_id: child, mode: 'cluster', reason: 'The user asked to add the family to the tree.' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Not promoted. "Arno Quist" is linked to 3 parents ("Bruno Quist", "Clara Rehm", "Dora Stahl").');
    expect(await n('SELECT COUNT(*) FROM persons')).toBe(people);
  });

  it('refuses to undo a promotion once the person was edited', async () => {
    const t = await token();
    const sheet = await readySheet(t, 'Tamsin Voss', '1890');
    const promoted = await callTool(t, 'promote_factsheet', { factsheet_id: sheet, mode: 'create', reason: 'The user asked to add Tamsin to the tree.' });
    const [personId] = promoted.data.personIds as string[];
    await mcp.familyDb.run(sql`UPDATE persons SET notes = 'by hand', updated_at = ${new Date(Date.now() + 60_000).toISOString()} WHERE id = ${personId}`);
    const res = await callTool(t, 'undo_batch', { batch_id: promoted.data.batchId });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Not undone');
    expect(await n(`SELECT COUNT(*) FROM persons WHERE id = '${personId}' AND deleted_at IS NULL`)).toBe(1);
  });

  it('does not batch a merge', async () => {
    const t = await token();
    const base = await readySheet(t, 'Ulrik Weth', '1860');
    const created = await callTool(t, 'promote_factsheet', { factsheet_id: base, mode: 'create', reason: 'The user asked to add Ulrik to the tree.' });
    const [personId] = created.data.personIds as string[];
    const more = await readySheet(t, 'Ulrik Weth', '1860');
    const merged = await callTool(t, 'promote_factsheet', { factsheet_id: more, mode: 'merge', merge_into_person_id: personId, reason: 'The user asked to merge this into Ulrik.' });
    expect(merged.isError).toBe(false);
    expect(merged.data.batchId).toBeNull();
  });
});
