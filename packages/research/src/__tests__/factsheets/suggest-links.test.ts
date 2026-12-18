import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { suggestFactsheetLinks } from '../../factsheets/links';

let db: ReturnType<typeof createFamilyDb>;
let dir = '';
let n = 0;
const NOW = new Date().toISOString();

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-suggest-'));
  const url = `file:${path.join(dir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  db = createFamilyDb(url);
  await ensureFamilySchema(db, url);
});
beforeEach(async () => {
  await db.run(sql`DELETE FROM factsheet_links`);
  await db.run(sql`DELETE FROM research_facts`);
  await db.run(sql`DELETE FROM factsheets`);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

async function sheet(title: string, facts: Array<[string, string]> = [], status = 'draft') {
  const s = `fs${++n}`;
  await db.run(sql`INSERT INTO factsheets (id, title, status, created_by, created_at, updated_at) VALUES (${s}, ${title}, ${status}, 'u', ${NOW}, ${NOW})`);
  for (const [t, v] of facts) {
    await db.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id, created_at, updated_at) VALUES (${`f${++n}`}, ${t}, ${v}, ${s}, ${NOW}, ${NOW})`);
  }
  return s;
}

describe('suggestFactsheetLinks', () => {
  it('matches a parent_name fact against the name facts of other factsheets, not only titles', async () => {
    const child = await sheet('Child record #1', [['parent_name', 'Ivan Ztestov']]);
    const father = await sheet('Record 77', [['given_name', 'Ivan'], ['surname', 'Ztestov']]);
    await sheet('Record 78', [['given_name', 'Karl'], ['surname', 'Ztestov']]);
    const out = await suggestFactsheetLinks(db, child);
    expect(out.map((s) => s.suggestedFactsheetId)).toEqual([father]);
    expect(out[0]).toMatchObject({ relationshipType: 'parent_child', role: 'parent', suggestedFactsheetTitle: 'Record 77' });
    expect(out[0].score).toBeGreaterThan(0.5);
    expect(out[0].why).toContain('parent_name');
    expect(out[0].factOn).toBe('this');
  });

  it('reads a name fact written "Given /Surname/", and spouse and sibling facts', async () => {
    const a = await sheet('A', [['spouse_name', 'Maria Ztestova'], ['sibling_name', 'Olga Zprobova']]);
    const maria = await sheet('M', [['name', 'Maria /Ztestova/']]);
    const olga = await sheet('O', [['given_name', 'Olga'], ['surname', 'Zprobova']]);
    const out = await suggestFactsheetLinks(db, a);
    expect(Object.fromEntries(out.map((s) => [s.suggestedFactsheetId, s.relationshipType]))).toEqual({ [maria]: 'spouse', [olga]: 'sibling' });
  });

  it('also finds the factsheet whose own relative facts name this one', async () => {
    const father = await sheet('Father', [['given_name', 'Wilhelm'], ['surname', 'Zkowal']]);
    const son = await sheet('Son', [['parent_name', 'Wilhelm Zkowal']]);
    const out = await suggestFactsheetLinks(db, father);
    expect(out.map((s) => [s.suggestedFactsheetId, s.role])).toEqual([[son, 'child']]);
  });

  it('skips linked, dismissed and unrelated factsheets, and a bare first name scores lower than a full name', async () => {
    const a = await sheet('A', [['parent_name', 'Ludwig Zmuller']]);
    const full = await sheet('Full', [['given_name', 'Ludwig'], ['surname', 'Zmuller']]);
    await sheet('Gone', [['given_name', 'Ludwig'], ['surname', 'Zmuller']], 'dismissed');
    await sheet('Other', [['given_name', 'Hans'], ['surname', 'Zschmidt']]);
    const out = await suggestFactsheetLinks(db, a);
    expect(out.map((s) => s.suggestedFactsheetId)).toEqual([full]);
    await db.run(sql`INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, created_at) VALUES ('lk1', ${full}, ${a}, 'parent_child', ${NOW})`);
    expect(await suggestFactsheetLinks(db, a)).toEqual([]);

    const b = await sheet('B', [['parent_name', 'Hans']]);
    const hansFull = await sheet('H', [['given_name', 'Hans'], ['surname', 'Zschmidt']]);
    const bare = (await suggestFactsheetLinks(db, b)).find((s) => s.suggestedFactsheetId === hansFull)!;
    const c = await sheet('C', [['parent_name', 'Hans Zschmidt']]);
    const complete = (await suggestFactsheetLinks(db, c)).find((s) => s.suggestedFactsheetId === hansFull)!;
    expect(bare.score).toBeLessThan(complete.score);
  });

  it('keeps matching titles', async () => {
    const a = await sheet('A', [['spouse_name', 'Zunique Title Person']]);
    const t = await sheet('Zunique Title Person (b. 1850)');
    expect((await suggestFactsheetLinks(db, a)).map((s) => s.suggestedFactsheetId)).toEqual([t]);
  });
});
