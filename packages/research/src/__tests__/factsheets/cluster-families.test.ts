import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  FactsheetNotPromotableError, getPromotableCluster, planClusterFamilies, promoteFactsheetCluster,
} from '../../factsheets/promote';
import { openTestFamilyDb, type TestFamilyDb } from '../helpers/family-db';

const plan = (...links: Array<[string, string, string]>) =>
  planClusterFamilies(links.map(([from, type, to]) => ({ from, to, type })))
    .map((f) => `${f.partners.join('+') || 'unknown'}: ${f.children.join(' ')}`);

describe('planClusterFamilies', () => {
  it('puts two parents of one child in one family', () => {
    expect(plan(['dad', 'parent_child', 'kid'], ['mum', 'parent_child', 'kid'])).toEqual(['dad+mum: kid']);
  });
  it('adds a child of one spouse to the couple', () => {
    expect(plan(['dad', 'spouse', 'mum'], ['dad', 'parent_child', 'kid'])).toEqual(['dad+mum: kid']);
  });
  it('does not guess the other parent of someone married twice', () => {
    expect(plan(['dad', 'spouse', 'w1'], ['dad', 'spouse', 'w2'], ['dad', 'parent_child', 'kid']))
      .toEqual(['dad+w1: ', 'dad+w2: ', 'dad: kid']);
  });
  it('reads partner like spouse and does not repeat a couple', () => {
    expect(plan(['a', 'partner', 'b'], ['b', 'spouse', 'a'])).toEqual(['a+b: ']);
  });
  it('gives siblings the same family, with or without known parents', () => {
    expect(plan(['a', 'sibling', 'b'])).toEqual(['unknown: a b']);
    expect(plan(['dad', 'parent_child', 'a'], ['a', 'sibling', 'b'])).toEqual(['dad: a b']);
    expect(plan(['a', 'sibling', 'b'], ['c', 'sibling', 'd'], ['b', 'sibling', 'c'])).toEqual(['unknown: a b c d']);
  });
  it('refuses three parents and a loop', () => {
    expect(() => plan(['a', 'parent_child', 'k'], ['b', 'parent_child', 'k'], ['c', 'parent_child', 'k'])).toThrow(FactsheetNotPromotableError);
    expect(() => plan(['a', 'parent_child', 'b'], ['b', 'parent_child', 'a'])).toThrow(/own ancestor/);
  });
});

describe('promoteFactsheetCluster', () => {
  let t: TestFamilyDb;
  beforeEach(async () => {
    t = await openTestFamilyDb();
    for (const id of ['dad', 'mum', 'kid']) {
      await t.sheet(id);
      await t.fact(`${id}-n`, 'name', `${id} Testov`, { sheet: id });
    }
    await t.link('dad', 'kid', 'parent_child');
    await t.link('mum', 'kid', 'parent_child');
  });
  afterEach(() => t.close());

  const count = async (table: string) => (await t.db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM ${sql.raw(table)}`))[0]!.n;

  it('adds one family, with ancestor paths and summaries', async () => {
    expect(await promoteFactsheetCluster(t.db, 'kid', 'u')).toMatchObject({ personsCreated: 3, familiesCreated: 1, childLinksCreated: 1 });
    const kid = (await t.db.all<{ parent_count: number; ancestors: number }>(sql`
      SELECT s.parent_count, (SELECT COUNT(*) FROM ancestor_paths a WHERE a.descendant_id = s.person_id AND a.depth = 1) AS ancestors
      FROM person_summary s JOIN factsheets f ON f.promoted_person_id = s.person_id WHERE f.id = 'kid'`))[0];
    expect(kid).toEqual({ parent_count: 2, ancestors: 2 });
  });

  it('leaves out factsheets that are already in the tree, dismissed or proposals', async () => {
    await promoteFactsheetCluster(t.db, 'dad', 'u');
    for (const [id, status] of [['new', 'ready'], ['old', 'dismissed']] as const) {
      await t.sheet(id, { status });
      await t.fact(`${id}-n`, 'name', `${id} Testov`, { sheet: id });
      await t.link('kid', id, 'spouse');
    }
    await t.link('new', 'old', 'sibling');
    expect((await getPromotableCluster(t.db, 'new')).map((m) => m.id)).toEqual(['new']);
    await promoteFactsheetCluster(t.db, 'new', 'u');
    expect(await count('persons')).toBe(4);
  });

  it('cannot run twice', async () => {
    await promoteFactsheetCluster(t.db, 'dad', 'u');
    await expect(promoteFactsheetCluster(t.db, 'mum', 'u')).rejects.toThrow(FactsheetNotPromotableError);
    expect(await count('persons')).toBe(3);
  });

  it('refuses, and changes nothing, when a member has an open conflict', async () => {
    await t.fact('b1', 'birth_date', '1850', { sheet: 'mum' });
    await t.fact('b2', 'birth_date', '1861', { sheet: 'mum' });
    const err = await promoteFactsheetCluster(t.db, 'dad', 'u').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FactsheetNotPromotableError);
    expect((err as FactsheetNotPromotableError).blockers).toEqual([expect.objectContaining({ factsheetId: 'mum' })]);
    expect(await count('persons')).toBe(0);
  });
});
