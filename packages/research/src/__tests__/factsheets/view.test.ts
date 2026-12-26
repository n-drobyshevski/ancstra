import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  _forceRepromoteClusterMemberInTransaction, countRelationshipProposals, getFactsheetView, listFactsheetEntries, listSpareFacts,
  promoteFactsheetCluster, promoteSingleFactsheet, suggestFactsheetLinks, unmergeFactsheet, unmergeFactsheetCluster,
} from '../../factsheets';
import { openTestFamilyDb, type TestFamilyDb } from '../helpers/family-db';

// On the real schema: its foreign keys are what "take out of the tree" has to respect.
let t: TestFamilyDb;
beforeEach(async () => {
  t = await openTestFamilyDb();
  await t.item('i1', 'Register', 'https://example.org');
  await t.item('i2', 'File', 'javascript:alert(1)');
  await t.sheet('son', { title: 'Пётр, son' });
  await t.fact('n1', 'name', 'Пётр Testov', { sheet: 'son', item: 'i1' });
  await t.fact('b1', 'birth_date', '1835', { sheet: 'son', item: 'i1' });
  await t.fact('p1', 'parent_name', 'Иван Testov', { sheet: 'son', item: 'i1' });
  await t.sheet('dad', { title: 'Иван, father' });
  await t.fact('n2', 'name', 'Иван Testov', { sheet: 'dad', item: 'i2' });
});
afterEach(() => t.close());

const count = async (table: string) => (await t.db.all<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM ${table}`)))[0]!.n;

describe('getFactsheetView', () => {
  it('shows facts with their sources, and only web links', async () => {
    await t.fact('b2', 'birth_date', '1841', { sheet: 'son' });
    const v = (await getFactsheetView(t.db, 'son'))!;
    expect(v.facts.map((f) => [f.type, f.source?.title ?? null, f.source?.url ?? null, f.accepted])).toEqual([
      ['name', 'Register', 'https://example.org', null], ['birth_date', 'Register', 'https://example.org', null],
      ['parent_name', 'Register', 'https://example.org', null], ['birth_date', null, null, null],
    ]);
    expect(v.conflicts).toEqual([{ factType: 'birth_date', factIds: ['b1', 'b2'] }]);
    expect((await getFactsheetView(t.db, 'dad'))!.facts[0]!.source).toEqual({ id: 'i2', title: 'File', url: null });
    expect(await getFactsheetView(t.db, 'nope')).toBeNull();
  });

  it('says what a linked factsheet is to this one, from both ends', async () => {
    await t.link('dad', 'son', 'parent_child');
    const [son, dad] = await Promise.all([getFactsheetView(t.db, 'son'), getFactsheetView(t.db, 'dad')]);
    expect(son!.links.map((l) => [l.as, l.factsheet.id])).toEqual([['parent', 'dad']]);
    expect(dad!.links.map((l) => [l.as, l.factsheet.id])).toEqual([['child', 'son']]);
    expect(son!.cluster.map((m) => m.id).sort()).toEqual(['dad', 'son']);
  });

  it('suggests a link to the relative named in a fact, never to a relationship proposal', async () => {
    await t.person('ivan', 'Иван');
    await t.person('anna', 'Анна');
    await t.proposal('ask', 'ivan', 'anna');
    expect((await getFactsheetView(t.db, 'son'))!.suggestions).toEqual([
      { as: 'parent', factsheet: { id: 'dad', title: 'Иван, father' }, factId: 'p1', value: 'Иван Testov' },
    ]);
    expect((await suggestFactsheetLinks(t.db, 'son')).map((s) => s.suggestedFactsheetId)).toEqual(['dad']);
  });
});

it('lists factsheets about people and counts proposals apart', async () => {
  await t.person('ivan', 'Иван');
  await t.person('anna', 'Анна');
  await t.proposal('ask', 'ivan', 'anna');
  await t.proposal('old', 'anna', 'ivan', 'parent_name', { status: 'dismissed' });
  expect((await listFactsheetEntries(t.db)).map((e) => [e.id, e.factCount]).sort()).toEqual([['dad', 1], ['son', 3]]);
  expect(await countRelationshipProposals(t.db)).toBe(1);
});

it('offers facts that are on no factsheet', async () => {
  await t.person('ivan', 'Иван');
  await t.fact('free', 'residence', 'Minsk', { person: 'ivan', item: 'i1' });
  expect(await listSpareFacts(t.db)).toEqual([
    { id: 'free', type: 'residence', value: 'Minsk', confidence: 'medium', personName: 'Иван Testov', sourceTitle: 'Register' },
  ]);
});

describe('taking people out of the tree', () => {
  it('takes one person out and frees a factsheet merged into them', async () => {
    const { personId } = await promoteSingleFactsheet(t.db, { factsheetId: 'son', mode: 'create', userId: 'u' });
    await t.db.run(sql`UPDATE factsheets SET status = 'merged', promoted_person_id = ${personId} WHERE id = 'dad'`);
    await unmergeFactsheet(t.db, { factsheetId: 'son', reason: 'wrong person', actorId: 'u' });
    expect(await count('persons')).toBe(0);
    for (const id of ['son', 'dad']) expect(await getFactsheetView(t.db, id)).toMatchObject({ status: 'ready', person: null });
  });

  it('takes a group out together and leaves the factsheets linked', async () => {
    await t.link('dad', 'son', 'parent_child');
    await promoteFactsheetCluster(t.db, 'son', 'u');
    const promoted = (await getFactsheetView(t.db, 'son'))!;
    expect(promoted.treeCluster).toMatchObject({ kind: 'members', edgeCount: { families: 1, children: 1 } });
    await unmergeFactsheetCluster(t.db, { factsheetId: 'son', reason: 'wrong family', actorId: 'u' });
    for (const table of ['persons', 'families', 'children', 'events', 'source_citations']) expect([table, await count(table)]).toEqual([table, 0]);
    expect(await getFactsheetView(t.db, 'son')).toMatchObject({ status: 'ready', treeCluster: null, links: [{ as: 'parent' }] });
  });

  it('replaces one person of a group with what the factsheet says', async () => {
    await t.link('dad', 'son', 'parent_child');
    await promoteFactsheetCluster(t.db, 'son', 'u');
    const [{ id: clusterPromotionId }] = await t.db.all<{ id: string }>(sql`SELECT cluster_promotion_id AS id FROM factsheets WHERE id = 'son'`) as [{ id: string }];
    const old = (await getFactsheetView(t.db, 'son'))!.person!.id;
    const { personId } = await _forceRepromoteClusterMemberInTransaction(t.db, {
      factsheetId: 'son', reason: 'undo edits', actorId: 'u', threadId: null, clusterPromotionId, personIdOld: old,
    }, new Date().toISOString());
    expect(personId).not.toBe(old);
    expect(await getFactsheetView(t.db, 'son')).toMatchObject({ status: 'promoted', person: { id: personId }, treeCluster: { edgeCount: { children: 1 } } });
    expect(await count('persons')).toBe(2);
  });
});
