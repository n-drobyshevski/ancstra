/**
 * Tree group tools through the real /api/mcp route: reads need only the
 * normal scope and a viewer role; writes need tree:edit and an editor role.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { setupMcpFamily, insertPerson, seedToken, callTool, rpc } from './harness';

const SURNAME = 'Zzlivingtestova';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-tree-groups-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-a', given: 'Karl', surname: 'Exampleson', birth: '1900', birthPlace: 'Northvale, Eastland', death: '1970' });
    await insertPerson(db, { id: 'p-b', given: 'Anna', surname: 'Exampleson', sex: 'F', birth: '1905', birthPlace: 'Millbrook', death: '1980' });
    await insertPerson(db, { id: 'p-c', given: 'Olaf', surname: 'Exampleson', birth: '1930', birthPlace: 'NORTHVALE', death: '2000' });
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: SURNAME, living: true, birth: '1980', birthPlace: 'Northvale' });
  },
  beforeEachTest: async ({ familyDb }) => {
    await familyDb.run(sql`DELETE FROM tree_group_members`);
    await familyDb.run(sql`DELETE FROM tree_groups`);
  },
});

const reader = () => seedToken(mcp, ['research']);
const editor = () => seedToken(mcp, ['research', 'tree:edit']);
const setRole = (role: 'owner' | 'admin' | 'editor' | 'viewer') => mcp.central.update(centralSchema.familyMembers).set({ role }).run();

describe('tools/list', () => {
  it('describes the group tools with titles and honest annotations', async () => {
    const { body } = await rpc(await reader(), 'tools/list');
    const tools = body.result.tools as Array<{ name: string; title?: string; annotations: Record<string, boolean> }>;
    const by = (n: string) => tools.find((t) => t.name === n)!;
    for (const n of ['list_tree_groups', 'preview_place_group', 'create_tree_group', 'update_tree_group', 'set_tree_group_members', 'delete_tree_group']) {
      expect(by(n).title, n).toBeTruthy();
      expect(by(n).annotations.openWorldHint, n).toBe(false);
    }
    expect(by('list_tree_groups').annotations.readOnlyHint).toBe(true);
    expect(by('preview_place_group').annotations.readOnlyHint).toBe(true);
    expect(by('delete_tree_group').annotations.destructiveHint).toBe(true);
    expect(by('create_tree_group').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });
});

describe('reading', () => {
  it('lets a viewer list and preview, with living people as ids only', async () => {
    const ed = await editor();
    const rd = await reader();
    const made = await callTool(ed, 'create_tree_group', { name: 'Northvale', colour: 'moss', kind: 'place', place_query: 'northvale' });
    expect(made.isError).toBe(false);
    expect(made.data).toMatchObject({ name: 'Northvale', colour: 'moss', kind: 'place', memberCount: 3 });
    expect(made.data.members).toContainEqual({ id: 'p-live', living: true });
    expect(made.data.members).toContainEqual({ id: 'p-a', name: 'Karl Exampleson' });
    expect(made.text).not.toContain(SURNAME);

    await setRole('viewer');
    const list = await callTool(rd, 'list_tree_groups', {});
    expect(list.isError).toBe(false);
    expect(list.data.groups).toHaveLength(1);
    expect(list.text).not.toContain(SURNAME);

    const prev = await callTool(rd, 'preview_place_group', { place_query: 'Northvale' });
    expect(prev.data.count).toBe(3);
    expect(prev.data.sample.length).toBe(3);
    expect(prev.data.matchingPlaces.map((p: { place: string }) => p.place).sort()).toEqual(['NORTHVALE', 'Northvale', 'Northvale, Eastland']);
    expect(prev.text).not.toContain(SURNAME);
  });
});

describe('writing', () => {
  it('refuses a token without tree:edit, and a viewer with it', async () => {
    const args = { name: 'X', kind: 'manual' };
    const rd = await reader();
    const ed = await editor();
    const noScope = await callTool(rd, 'create_tree_group', args);
    expect(noScope.isError).toBe(true);
    expect(noScope.text).toContain("'tree:edit' scope");
    await setRole('viewer');
    const viewer = await callTool(ed, 'create_tree_group', args);
    expect(viewer.isError).toBe(true);
    expect(viewer.text).toContain('Not allowed');
    for (const [tool, a] of [
      ['update_tree_group', { group_id: 'g', name: 'Y' }],
      ['set_tree_group_members', { group_id: 'g', add: ['p-a'] }],
      ['delete_tree_group', { group_id: 'g' }],
    ] as const) {
      expect((await callTool(rd, tool, a)).isError, tool).toBe(true);
    }
  });

  it('allows an editor with tree:edit through the whole life of a group, and logs it with the token', async () => {
    await setRole('editor');
    const ed = await editor();
    const made = await callTool(ed, 'create_tree_group', { name: 'Founders', kind: 'manual', person_ids: ['p-a', 'p-b'] });
    expect(made.isError).toBe(false);
    const id = made.data.id as string;
    expect(made.data.memberCount).toBe(2);

    const upd = await callTool(ed, 'update_tree_group', { group_id: id, name: 'Founders line', colour: 'plum', visible: false });
    expect(upd.data).toMatchObject({ name: 'Founders line', colour: 'plum', visible: false });

    const mem = await callTool(ed, 'set_tree_group_members', { group_id: id, add: ['p-c'], remove: ['p-a'] });
    expect(mem.data).toMatchObject({ added: 1, removed: 1 });
    expect(mem.data.group.members.map((m: { id: string }) => m.id).sort()).toEqual(['p-b', 'p-c']);

    const del = await callTool(ed, 'delete_tree_group', { group_id: id });
    expect(del.data).toMatchObject({ deleted: id });
    expect((await callTool(ed, 'list_tree_groups', {})).data.groups).toEqual([]);

    const feed = await mcp.central.select().from(centralSchema.activityFeed).all();
    const actions = feed.map((a) => a.action).filter((a) => a.startsWith('tree_group_'));
    expect(actions).toEqual(['tree_group_created', 'tree_group_updated', 'tree_group_updated', 'tree_group_deleted']);
    for (const a of feed.filter((x) => x.action.startsWith('tree_group_'))) {
      expect(JSON.parse(a.metadata!)).toMatchObject({ via: 'mcp', tokenId: 'tok-research-tree:edit' });
    }
  });

  it('removing a matching person from a place group writes an exclude', async () => {
    const ed = await editor();
    const made = await callTool(ed, 'create_tree_group', { name: 'Northvale', kind: 'place', place_query: 'Northvale' });
    const res = await callTool(ed, 'set_tree_group_members', { group_id: made.data.id, remove: ['p-a'] });
    expect(res.data.group.memberCount).toBe(2);
    const rows = await mcp.familyDb.all<{ mode: string }>(sql`SELECT mode FROM tree_group_members WHERE person_id = 'p-a'`);
    expect(rows).toEqual([{ mode: 'exclude' }]);
  });

  it('returns every validation problem together', async () => {
    const ed = await editor();
    const res = await callTool(ed, 'create_tree_group', { name: '   ', kind: 'place' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Name is required');
    expect(res.text).toContain('place text');

    const manual = await callTool(ed, 'create_tree_group', { name: 'M', kind: 'manual', place_query: 'x' });
    expect(manual.isError).toBe(true);

    const unknown = await callTool(ed, 'create_tree_group', { name: 'M', kind: 'manual', person_ids: ['nope'] });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('nope');

    const made = await callTool(ed, 'create_tree_group', { name: 'M', kind: 'manual' });
    const empty = await callTool(ed, 'update_tree_group', { group_id: made.data.id });
    expect(empty.isError).toBe(true);
    const both = await callTool(ed, 'set_tree_group_members', { group_id: made.data.id, add: ['p-a'], remove: ['p-a'] });
    expect(both.isError).toBe(true);
    const missing = await callTool(ed, 'delete_tree_group', { group_id: 'nope' });
    expect(missing.isError).toBe(true);
  });
});

describe('a group called "Unconfirmed"', () => {
  it('marks whoever joins it and says who', async () => {
    const ed = await editor();
    const made = await callTool(ed, 'create_tree_group', { name: 'Unconfirmed', kind: 'manual', person_ids: ['p-a'] });
    expect(made.data.markedUnconfirmed).toEqual(['p-a']);
    const added = await callTool(ed, 'set_tree_group_members', { group_id: made.data.id, add: ['p-a', 'p-c'] });
    expect(added.data.group.markedUnconfirmed).toEqual(['p-c']);
    expect((await callTool(ed, 'get_person', { person_id: 'p-c' })).data).toMatchObject({ unconfirmed: true });

    const other = await callTool(ed, 'create_tree_group', { name: 'Founders', kind: 'manual', person_ids: ['p-b'] });
    expect(other.data).not.toHaveProperty('markedUnconfirmed');
    await mcp.familyDb.run(sql`UPDATE persons SET unconfirmed = 0`);
  });
});
