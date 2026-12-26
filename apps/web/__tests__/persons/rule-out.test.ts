/**
 * "Not ours" against a real family database: who can be ruled out, which links
 * go and come back, and that every list of the family leaves them out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema, rebuildAllSummaries, setUnconfirmed, type Database } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { listRelationshipProposals } from '@ancstra/research';
import { planMerge } from '@/lib/persons/merge-people';
import { queryPersonsForGedcomExport } from '@/lib/persons/query-export';
import { bringBackPeople, ruleOutPeople } from '@/lib/persons/rule-out';
import type { PersonsFilters } from '@/lib/persons/search-params';
import { assemblePersonDetail, getProposedRelationshipsForTree, getRuledOutPeople, getTreeData, searchPersonsFts } from '@/lib/queries';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const NOW = '2026-01-01T00:00:00.000Z';
let dir: string;
let db: ReturnType<typeof createFamilyDb>;
const web = () => db as unknown as Database;

const FILTERS: PersonsFilters = {
  q: '', sex: [], living: [], validation: [], bornFrom: null, bornTo: null, diedFrom: null, diedTo: null,
  place: '', placeScope: 'birth', citations: 'any', hasProposals: false, complGte: null,
  sort: 'edited', dir: 'desc', page: 1, size: 20, hide: [],
};

/** Confirmed people have a capital letter, unconfirmed ones don't. */
async function people(...ids: string[]) {
  for (const id of ids) {
    await db.run(sql`INSERT INTO persons (id, sex, is_living, unconfirmed, created_at, updated_at) VALUES (${id}, 'U', 0, ${id === id.toLowerCase() ? 1 : 0}, ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, ${id}, 'Testov', 1, ${NOW})`);
  }
}
async function family(id: string, partners: string[], kids: string[]) {
  await db.run(sql`INSERT INTO families (id, partner1_id, partner2_id, created_at, updated_at) VALUES (${id}, ${partners[0] ?? null}, ${partners[1] ?? null}, ${NOW}, ${NOW})`);
  for (const k of kids) await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES (${`${id}-${k}`}, ${id}, ${k}, ${NOW})`);
}
async function proposal(id: string, person1: string, person2: string) {
  await db.run(sql`INSERT INTO factsheets (id, title, entity_type, status, notes, created_by, created_at, updated_at) VALUES (${id}, ${id}, 'family_unit', 'draft', 'Same house in 1897.', 'u1', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO research_facts (id, person_id, fact_type, fact_value, extraction_method, factsheet_id, created_at, updated_at) VALUES (${`f-${id}`}, ${person1}, 'parent_name', ${person2}, 'ai_extracted', ${id}, ${NOW}, ${NOW})`);
}

const links = async () => ({
  families: await db.all<{ id: string; a: string | null; b: string | null }>(sql`SELECT id, partner1_id AS a, partner2_id AS b FROM families WHERE deleted_at IS NULL ORDER BY id`),
  children: (await db.all<{ id: string }>(sql`SELECT id FROM children ORDER BY id`)).map((c) => c.id),
  paths: await db.all(sql`SELECT ancestor_id, descendant_id, depth FROM ancestor_paths WHERE depth > 0 ORDER BY 1, 2`),
});
const rule = (ids: string[], reason?: string) => ruleOutPeople(db, { personIds: ids, reason, actorId: 'u1' });
const back = (ids: string[]) => bringBackPeople(db, { personIds: ids, actorId: 'u1' });
const onTree = async () => (await getTreeData(web())).persons.map((p) => p.id).sort();

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-rule-out-'));
  const url = `file:${path.join(dir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  db = createFamilyDb(url);
  await ensureFamilySchema(db, url);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('ruling people out', () => {
  it('only takes unconfirmed people, and keeps the reason', async () => {
    await people('Ada', 'ben');
    await rebuildAllSummaries(web());
    expect((await rule(['Ada', 'ben', 'nobody'], '  A namesake. ')).changed).toEqual(['ben']);
    expect((await rule(['ben'], 'again')).changed).toEqual([]);
    expect(await onTree()).toEqual(['Ada']);
    expect(await getRuledOutPeople(web())).toEqual([expect.objectContaining({ id: 'ben', reason: 'A namesake.' })]);
    expect((await assemblePersonDetail(web(), 'ben'))?.ruledOut).toMatchObject({ reason: 'A namesake.' });
  });

  it('leaves them out of search and exports, and refuses to confirm or merge them', async () => {
    await people('Ada', 'ben');
    await rebuildAllSummaries(web());
    await rule(['ben']);
    expect((await searchPersonsFts(web(), 'Testov', 10)).map((p) => p.id)).toEqual(['Ada']);
    const exported = await queryPersonsForGedcomExport(web(), FILTERS);
    expect(JSON.stringify(exported)).not.toContain('"ben"');
    expect(await setUnconfirmed(db, ['ben'], false)).toEqual([]);
    await expect(planMerge(db, 'Ada', 'ben')).rejects.toThrow('not ours');
  });

  it('takes a spouse out of the family and puts them back', async () => {
    await people('Ada', 'ben', 'cid');
    await family('f', ['Ada', 'ben'], ['cid']);
    await rebuildAllSummaries(web());
    const before = await links();
    await rule(['ben']);
    expect(await links()).toMatchObject({ families: [{ id: 'f', a: 'Ada', b: null }], children: ['f-cid'], paths: [{ ancestor_id: 'Ada', descendant_id: 'cid' }] });
    expect(await back(['ben'])).toMatchObject({ changed: ['ben'], lost: 0 });
    expect({ ...(await links()), paths: null }).toEqual({ ...before, paths: null });
    expect((await links()).paths).toHaveLength(2);
    expect(await onTree()).toEqual(['Ada', 'ben', 'cid']);
  });

  it('keeps the links among people ruled out together, and brings back one at a time', async () => {
    await people('Ada', 'ben', 'cid', 'dan');
    // Ada and ben are siblings; ben is the father of cid and dan.
    await family('s', [], ['Ada', 'ben']);
    await family('f', ['ben'], ['cid', 'dan']);
    await rebuildAllSummaries(web());
    await rule(['ben', 'cid', 'dan']);
    // Ada alone is no family, so it is dissolved.
    expect(await links()).toMatchObject({ families: [{ id: 'f' }], children: ['f-cid', 'f-dan'] });
    expect((await getTreeData(web())).families).toEqual([]);

    expect(await back(['cid'])).toMatchObject({ changed: ['cid'], lost: 0 });
    expect(await onTree()).toEqual(['Ada', 'cid']);
    expect((await getTreeData(web())).childLinks).toEqual([]);
    expect(await back(['ben', 'dan'])).toMatchObject({ lost: 0 });
    expect(await links()).toMatchObject({ families: [{ id: 'f' }, { id: 's' }], children: ['f-cid', 'f-dan', 's-Ada', 's-ben'] });
  });

  it('does not push out someone who has taken the place since', async () => {
    await people('Ada', 'ben', 'cid', 'Eva');
    await family('f', ['Ada', 'ben'], ['cid']);
    await rebuildAllSummaries(web());
    await rule(['ben']);
    await db.run(sql`UPDATE families SET partner2_id = 'Eva' WHERE id = 'f'`);
    expect(await back(['ben'])).toMatchObject({ changed: ['ben'], lost: 1 });
    expect((await links()).families).toEqual([{ id: 'f', a: 'Ada', b: 'Eva' }]);
  });

  it('declines the proposals about them, and reopens those on the way back', async () => {
    await people('Ada', 'ben', 'cid');
    await proposal('p1', 'Ada', 'ben');
    await proposal('p2', 'Ada', 'cid');
    await rebuildAllSummaries(web());
    expect(await getProposedRelationshipsForTree(web())).toEqual([
      expect.objectContaining({ id: 'p1', reason: 'Same house in 1897.' }), expect.objectContaining({ id: 'p2' }),
    ]);
    expect((await rule(['ben'])).proposals).toEqual(['p1']);
    const open = async () => (await listRelationshipProposals(web(), { statuses: ['draft'] })).map((p) => p.factsheetId).sort();
    expect(await open()).toEqual(['p2']);
    expect((await back(['ben'])).proposals).toEqual(['p1']);
    expect(await open()).toEqual(['p1', 'p2']);
  });
});
