import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { ClusterFamilyError } from '../../factsheets/cluster-families';
import { FactsheetNotPromotableError, promoteFactsheetCluster, promoteSingleFactsheet } from '../../factsheets/promote';
import { unmergeFactsheetCluster } from '../../factsheets/unmerge-cluster';
import { getFactsheetView } from '../../factsheets/view';
import { openTestFamilyDb, type TestFamilyDb } from '../helpers/family-db';

/** Promoting a group on the real schema, with what the factsheet page is told about it. */
describe('promoting linked factsheets', () => {
  let t: TestFamilyDb;
  const add = async (...ids: string[]) => {
    for (const id of ids) {
      await t.sheet(id);
      await t.fact(`${id}-n`, 'name', `${id} Testov`, { sheet: id });
    }
  };
  beforeEach(async () => {
    t = await openTestFamilyDb();
    await add('dad', 'mum', 'kid');
    await t.link('dad', 'kid', 'parent_child');
    await t.link('mum', 'kid', 'parent_child');
  });
  afterEach(() => t.close());

  const count = async (table: string) => (await t.db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM ${sql.raw(table)}`))[0]!.n;
  /** "partner+partner: child, child" by factsheet id. */
  const tree = async () => (await t.db.all<{ a: string | null; b: string | null; kids: string | null }>(sql`
    SELECT (SELECT id FROM factsheets WHERE promoted_person_id = f.partner1_id) AS a,
           (SELECT id FROM factsheets WHERE promoted_person_id = f.partner2_id) AS b,
           (SELECT GROUP_CONCAT(id) FROM (
             SELECT s.id FROM children c JOIN factsheets s ON s.promoted_person_id = c.person_id WHERE c.family_id = f.id ORDER BY s.id)) AS kids
    FROM families f WHERE f.deleted_at IS NULL`)).map((f) => `${[f.a ?? '-', f.b ?? '-'].sort().join('+')}: ${f.kids ?? ''}`).sort();
  const alone = (id: string) => promoteFactsheetCluster(t.db, id, 'u', null, { onlyThis: true });

  it('refuses, and changes nothing, when a member has an open conflict', async () => {
    await t.fact('b1', 'birth_date', '1850', { sheet: 'mum' });
    await t.fact('b2', 'birth_date', '1861', { sheet: 'mum' });
    const err = await promoteFactsheetCluster(t.db, 'dad', 'u').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FactsheetNotPromotableError);
    expect((err as FactsheetNotPromotableError).blockers).toEqual([expect.objectContaining({ factsheetId: 'mum' })]);
    expect(await count('persons')).toBe(0);
  });

  it('leaves out dismissed factsheets, whoever hangs on them, and proposals', async () => {
    await add('old', 'beyond');
    await t.link('kid', 'old', 'spouse');
    await t.link('old', 'beyond', 'sibling');
    await t.db.run(sql`UPDATE factsheets SET status = 'dismissed' WHERE id = 'old'`);
    expect((await getFactsheetView(t.db, 'kid'))!.cluster.map((m) => m.id).sort()).toEqual(['dad', 'kid', 'mum']);
    expect((await promoteFactsheetCluster(t.db, 'kid', 'u')).personsCreated).toBe(3);

    await expect(promoteFactsheetCluster(t.db, 'old', 'u')).rejects.toThrow(FactsheetNotPromotableError);
    await t.person('p1');
    await t.person('p2');
    await t.proposal('ask', 'p1', 'p2');
    await expect(promoteFactsheetCluster(t.db, 'ask', 'u')).rejects.toThrow(FactsheetNotPromotableError);
    expect(await count('persons')).toBe(5);
  });

  it('adds one person and links them to the relatives in the tree only', async () => {
    await promoteSingleFactsheet(t.db, { factsheetId: 'dad', mode: 'create', userId: 'u' });
    const view = (await getFactsheetView(t.db, 'kid'))!;
    expect(view.relatives).toEqual([{ id: 'dad', title: 'dad' }]);
    expect(view.cluster.map((m) => m.id).sort()).toEqual(['kid', 'mum']);

    expect(await alone('kid')).toMatchObject({ personsCreated: 1, familiesCreated: 1, childLinksCreated: 1 });
    expect(await tree()).toEqual(['-+dad: kid']);
    // Mum was left for later, and is linked when her turn comes.
    await alone('mum');
    expect(await tree()).toEqual(['dad+mum: kid']);

    await unmergeFactsheetCluster(t.db, { factsheetId: 'mum', reason: 'wrong', actorId: 'u' });
    expect(await tree()).toEqual(['-+dad: kid']);
    expect(await count('persons')).toBe(2);
  });

  it('says what is wrong with the links before anything is added', async () => {
    await promoteFactsheetCluster(t.db, 'dad', 'u');
    await add('extra', 'free');
    await t.link('extra', 'kid', 'parent_child');
    await t.link('extra', 'free', 'spouse');
    const tooMany = { kind: 'parents', child: 'kid', parents: ['extra'], inTree: 2 };
    expect((await getFactsheetView(t.db, 'extra'))!.linkProblems).toEqual({ alone: [tooMany], together: [tooMany] });
    // Adding only this person has nothing to do with the wrong link.
    expect((await getFactsheetView(t.db, 'free'))!.linkProblems).toEqual({ alone: [], together: [tooMany] });
    await expect(alone('extra')).rejects.toThrow(ClusterFamilyError);
    expect(await count('persons')).toBe(3);
  });

  it('keeps siblings with unknown parents together, and takes their family out with them', async () => {
    await add('a', 'b', 'c');
    await t.link('a', 'b', 'sibling');
    await promoteFactsheetCluster(t.db, 'a', 'u');
    expect(await tree()).toEqual(['-+-: a,b']);
    const view = (await getFactsheetView(t.db, 'a'))!;
    expect(view.treeCluster).toMatchObject({ edgeCount: { families: 1, children: 2 } });

    // A later sibling joins the family and leaves it without the others.
    await t.link('b', 'c', 'sibling');
    await alone('c');
    expect(await tree()).toEqual(['-+-: a,b,c']);
    await unmergeFactsheetCluster(t.db, { factsheetId: 'c', reason: 'wrong', actorId: 'u' });
    expect(await tree()).toEqual(['-+-: a,b']);
    await unmergeFactsheetCluster(t.db, { factsheetId: 'a', reason: 'wrong', actorId: 'u' });
    expect(await count('families')).toBe(0);
    expect(await count('persons')).toBe(0);
  });

  it('writes who was added to the thread', async () => {
    await t.thread('th');
    await promoteFactsheetCluster(t.db, 'kid', 'u', 'th');
    expect(await t.db.all(sql`SELECT factsheet_id AS id FROM research_thread_events WHERE event_type = 'factsheet_promoted' ORDER BY 1`))
      .toEqual([{ id: 'dad' }, { id: 'kid' }, { id: 'mum' }]);
  });
});
