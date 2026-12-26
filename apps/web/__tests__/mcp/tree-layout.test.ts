/**
 * The layout tools through the real /api/mcp route, against a real family
 * database: reading, changing, who may, and undo beside other people's moves.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { refreshSummary, treeLayouts } from '@ancstra/db';
import * as centralSchema from '@ancstra/db/central-schema';
import { parseLayoutData } from '@/components/tree/tree-utils';
import { subscribe } from '@/lib/live/bus';
import type { LiveChange } from '@/lib/live/protocol';
import { mergeLayout } from '@/lib/tree/merge-layout';
import { setupMcpFamily, insertPerson, seedToken, callTool, rpc, NOW } from './harness';

const SURNAME = 'Zzlivingtestova';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-tree-layout-',
  seed: async (db) => {
    await insertPerson(db, { id: 'dad', given: 'Karl', surname: 'Exampleson', birth: '1900', death: '1970' });
    await insertPerson(db, { id: 'mum', given: 'Anna', surname: 'Exampleson', sex: 'F', birth: '1905', death: '1980' });
    await insertPerson(db, { id: 'olaf', given: 'Olaf', surname: 'Exampleson', birth: '1930', death: '2000' });
    await insertPerson(db, { id: 'rita', given: 'Rita', surname: 'Exampleson', sex: 'F', birth: '1933', death: '2001' });
    await insertPerson(db, { id: 'live', given: 'Ivan', surname: SURNAME, living: true, birth: '1980' });
    await db.run(sql`INSERT INTO families (id, partner1_id, partner2_id, created_at, updated_at) VALUES ('f-1', 'dad', 'mum', ${NOW}, ${NOW}), ('f-2', 'olaf', NULL, ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO children (id, family_id, person_id, child_order, created_at) VALUES ('c-1', 'f-1', 'olaf', 0, ${NOW}), ('c-2', 'f-1', 'rita', 1, ${NOW}), ('c-3', 'f-2', 'live', 0, ${NOW})`);
    for (const id of ['dad', 'mum', 'olaf', 'rita', 'live']) await refreshSummary(db, id);
  },
  beforeEachTest: async ({ familyDb }) => {
    await familyDb.run(sql`DELETE FROM tree_layouts`);
    await familyDb.run(sql`DELETE FROM change_batches`);
  },
});

const reader = () => seedToken(mcp, ['research']);
const editor = () => seedToken(mcp, ['research', 'tree:edit']);
const setRole = (role: 'owner' | 'admin' | 'editor' | 'viewer') => mcp.central.update(centralSchema.familyMembers).set({ role }).run();
const layouts = () => mcp.familyDb.select().from(treeLayouts).all();
const stored = async (id?: string) => {
  const row = id ? await mcp.familyDb.select().from(treeLayouts).where(eq(treeLayouts.id, id)).get() : (await layouts())[0];
  return parseLayoutData(row!.layoutData);
};

let stop: (() => void) | undefined;
afterEach(() => stop?.());
function listen() {
  const heard: LiveChange[] = [];
  stop = subscribe('f1', { receive: (e) => { heard.push(e.change); }, close: () => {} });
  return heard;
}

describe('get_tree_layout', () => {
  it('shows a viewer the automatic positions of a tree nobody arranged, and saves nothing', async () => {
    await setRole('viewer');
    const { data, text, isError } = await callTool(await reader(), 'get_tree_layout', {});
    expect(isError).toBe(false);
    expect(data.layout.id).toBeNull();
    expect(data.card).toEqual({ size: 'wide', width: 240, height: 70, gap: 40 });
    expect(data.cards).toHaveLength(5);
    expect(data.cards.at(-1)).toMatchObject({ id: 'live', living: true });
    expect(data.cards.find((c: { id: string }) => c.id === 'dad').name).toBe('Karl Exampleson');
    expect(text).not.toContain(SURNAME);
    expect(text).not.toContain('Ivan');
    expect(await layouts()).toHaveLength(0);
  });

  it('narrows to a branch, pages, and names ids that are not there', async () => {
    const t = await reader();
    const { data } = await callTool(t, 'get_tree_layout', { person_ids: ['olaf', 'nobody'], include: 'descendants' });
    expect(data.cards.map((c: { id: string }) => c.id)).toEqual(['olaf', 'live']);
    expect(data.notInTree).toEqual(['nobody']);
    const later = await callTool(t, 'get_tree_layout', { offset: 4 });
    expect(later.data).toMatchObject({ total: 5, cards: [{ id: 'live' }] });
    expect((await callTool(t, 'get_tree_layout', { layout_id: 'gone' })).isError).toBe(true);
  });
});

describe('update_tree_layout', () => {
  it('needs tree:edit and an editor role, and something to do', async () => {
    const colour = [{ person_ids: ['dad'], colour: 'moss' }];
    expect((await callTool(await reader(), 'update_tree_layout', { colour })).text).toContain('tree:edit');
    const t = await editor();
    expect((await callTool(t, 'update_tree_layout', {})).isError).toBe(true);
    expect((await callTool(t, 'update_tree_layout', { order: [] })).isError).toBe(true);
    await setRole('viewer');
    expect((await callTool(t, 'update_tree_layout', { colour })).isError).toBe(true);
    expect(await layouts()).toHaveLength(0);
    await setRole('editor');
    expect((await callTool(t, 'update_tree_layout', { colour })).isError).toBe(false);
  });

  it('makes the first layout, moves, orders and colours in one step, and tells open browsers', async () => {
    const t = await editor();
    const heard = listen();
    const { data, isError } = await callTool(t, 'update_tree_layout', {
      order: [{ person_ids: ['rita', 'olaf'], include: 'descendants' }],
      move: [{ person_ids: ['dad'], by: { x: 0, y: -50 } }],
      colour: [{ person_ids: ['olaf'], include: 'descendants', colour: 'teal' }],
    });
    expect(isError).toBe(false);
    expect(data).toMatchObject({ coloured: 2, batchId: expect.any(String), layout: { name: 'Default' } });
    const { positions, colors, nodeStyle } = await stored();
    expect(positions.rita.x).toBeLessThan(positions.olaf.x);
    expect(positions.dad.y).toBe(positions.mum.y - 50);
    expect(colors).toEqual({ olaf: 'teal', live: 'teal' });
    expect(nodeStyle).toBe('wide');
    expect(heard).toEqual([{ kind: 'layouts' }, { kind: 'layout', id: data.layout.id }]);

    const read = await callTool(t, 'get_tree_layout', { person_ids: ['olaf'] });
    expect(read.data.cards[0]).toMatchObject({ colour: 'teal', x: Math.round(positions.olaf.x) });
    const feed = await mcp.central.select().from(centralSchema.activityFeed).all();
    expect(feed.map((f) => f.action)).toEqual(['tree_layout_updated']);
  });

  it('changes nothing for an unknown person, a move without a target, or a layout that is not there', async () => {
    const t = await editor();
    const bad = await callTool(t, 'update_tree_layout', { colour: [{ person_ids: ['dad', 'who'], colour: 'moss' }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('who');
    expect((await callTool(t, 'update_tree_layout', { move: [{ person_ids: ['dad'] }] })).isError).toBe(true);
    expect((await callTool(t, 'update_tree_layout', { move: [{ person_ids: ['dad'], to: { x: 1, y: 1 }, by: { x: 1, y: 1 } }] })).isError).toBe(true);
    expect((await callTool(t, 'update_tree_layout', { layout_id: 'gone', arrange: 'rows' })).isError).toBe(true);
    for (const l of await layouts()) expect(parseLayoutData(l.layoutData).colors).toBeUndefined();
  });

  it('reports overlaps, and auto layout clears them and keeps colours', async () => {
    const t = await editor();
    const { data: before } = await callTool(t, 'get_tree_layout', {});
    const rita = before.cards.find((c: { id: string }) => c.id === 'rita');
    const messy = await callTool(t, 'update_tree_layout', {
      move: [{ person_ids: ['olaf'], to: { x: rita.x + 20, y: rita.y } }], colour: [{ person_ids: ['rita'], colour: 'rose' }],
    });
    expect(messy.data.overlapCount).toBe(1);
    expect([...messy.data.overlapping[0]].sort()).toEqual(['olaf', 'rita']);
    const tidy = await callTool(t, 'update_tree_layout', { arrange: 'rows' });
    expect(tidy.data).not.toHaveProperty('overlapping');
    const { data: after } = await callTool(t, 'get_tree_layout', {});
    expect(after.cards.map(({ colour: _, ...c }: Record<string, unknown>) => c)).toEqual(before.cards);
    expect((await stored()).colors).toEqual({ rita: 'rose' });
    const fan = await callTool(t, 'update_tree_layout', { arrange: 'fan' });
    expect(fan.isError).toBe(false);
    expect((await callTool(t, 'get_tree_layout', {})).data.layout.shape).toBe('fan');
  });

  it('changes only the layout it was given', async () => {
    await mcp.familyDb.insert(treeLayouts).values([
      { id: 'main', name: 'Main', isDefault: true, layoutData: '{"positions":{}}', createdAt: NOW, updatedAt: NOW },
      { id: 'mine', name: 'Mine', isDefault: false, layoutData: '{"dad":{"x":1,"y":2}}', createdAt: NOW, updatedAt: NOW },
    ]).run();
    const t = await editor();
    await callTool(t, 'update_tree_layout', { layout_id: 'mine', colour: [{ person_ids: ['dad'], colour: 'plum' }] });
    expect(await stored('mine')).toMatchObject({ positions: { dad: { x: 1, y: 2 } }, colors: { dad: 'plum' } });
    expect((await stored('main')).colors).toBeUndefined();
    const { data } = await callTool(t, 'get_tree_layout', {});
    expect(data.otherLayouts).toEqual([{ id: 'mine', name: 'Mine', isDefault: false }]);
  });

  it('does not make a batch when everything looks right already', async () => {
    const t = await editor();
    const colour = [{ person_ids: ['dad'], colour: 'moss' }];
    await callTool(t, 'update_tree_layout', { colour });
    const again = await callTool(t, 'update_tree_layout', { colour });
    expect(again.data).toMatchObject({ moved: 0, coloured: 0 });
    expect(again.data).not.toHaveProperty('batchId');
  });
});

describe('undo_batch of a layout change', () => {
  it('puts cards, colours and the fan back, for an editor, once', async () => {
    const t = await editor();
    await callTool(t, 'update_tree_layout', { colour: [{ person_ids: ['dad'], colour: 'moss' }], move: [{ person_ids: ['mum'], by: { x: 7, y: 7 } }] });
    const before = await stored();
    const { data } = await callTool(t, 'update_tree_layout', { arrange: 'fan', colour: [{ person_ids: ['dad'], colour: 'none' }, { person_ids: ['rita'], colour: 'sky' }] });
    expect((await stored()).fan).toBeTruthy();
    await setRole('editor');
    const heard = listen();
    const undone = await callTool(t, 'undo_batch', { batch_id: data.batchId });
    expect(undone.data).toMatchObject({ undone: true, keptAsChangedSince: 0 });
    const after = await stored();
    expect(after.fan).toBeUndefined();
    expect(after.colors).toEqual({ dad: 'moss' });
    for (const [id, at] of Object.entries(before.positions)) expect(after.positions[id]).toEqual(at);
    expect(heard).toEqual([{ kind: 'layout', id: data.layout.id }]);
    expect((await callTool(t, 'undo_batch', { batch_id: data.batchId })).isError).toBe(true);
  });

  it('leaves cards alone that someone moved or recoloured since', async () => {
    const t = await editor();
    await callTool(t, 'update_tree_layout', { arrange: 'rows' });
    const before = await stored();
    const { data } = await callTool(t, 'update_tree_layout', {
      move: [{ person_ids: ['olaf', 'rita'], by: { x: 0, y: 300 } }], colour: [{ person_ids: ['olaf', 'rita'], colour: 'amber' }],
    });
    await mergeLayout(mcp.familyDb, data.layout.id, { positions: { olaf: { x: 4, y: 4 } }, colors: { rita: 'plum' } });
    const undone = await callTool(t, 'undo_batch', { batch_id: data.batchId });
    expect(undone.data.keptAsChangedSince).toBe(2);
    const after = await stored();
    expect(after.positions).toMatchObject({ olaf: { x: 4, y: 4 }, rita: before.positions.rita });
    expect(after.colors).toEqual({ rita: 'plum' });
  });

  it('still needs an owner or admin for other batches, and a layout that exists', async () => {
    const t = await editor();
    const { data } = await callTool(t, 'update_tree_layout', { arrange: 'rows', colour: [{ person_ids: ['dad'], colour: 'sky' }] });
    await mcp.familyDb.run(sql`INSERT INTO change_batches (id, kind, created_by, token_id, created_at) VALUES ('b-p', 'person_update', 'u-alice', 'tok-x', ${NOW})`);
    await setRole('editor');
    const refused = await callTool(t, 'undo_batch', { batch_id: 'b-p' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('Not allowed');
    await mcp.familyDb.run(sql`DELETE FROM tree_layouts`);
    expect((await callTool(t, 'undo_batch', { batch_id: data.batchId })).text).toContain('no longer exists');
  });
});

it('describes itself honestly', async () => {
  const { body } = await rpc(await reader(), 'tools/list');
  const by = (n: string) => (body.result.tools as Array<{ name: string; title: string; annotations: Record<string, boolean> }>).find((t) => t.name === n)!;
  expect(by('get_tree_layout').annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
  expect(by('update_tree_layout').annotations).toMatchObject({ readOnlyHint: false, openWorldHint: false });
});
