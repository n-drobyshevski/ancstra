import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { reviewFactsheet } from '../../factsheets/review';

type Db = ReturnType<typeof createFamilyDb>;
let db: Db;
let dir = '';
let n = 0;
const NOW = new Date().toISOString();

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-review-'));
  const url = `file:${path.join(dir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  db = createFamilyDb(url);
  await ensureFamilySchema(db, url);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const id = (p: string) => `${p}${++n}`;

async function item(text: string | null = 'Entry: Pyotr Testov, born 1850, son of Ivan. Anna Testova, born 1825.') {
  const i = id('it');
  await db.run(sql`INSERT INTO research_items (id, title, full_text, discovery_method, created_by, created_at, updated_at) VALUES (${i}, 'Register', ${text}, 'paste_text', 'u', ${NOW}, ${NOW})`);
  return i;
}
async function sheet(title = 'Pyotr Testov') {
  const s = id('fs');
  await db.run(sql`INSERT INTO factsheets (id, title, created_by, created_at, updated_at) VALUES (${s}, ${title}, 'u', ${NOW}, ${NOW})`);
  return s;
}
async function fact(s: string, type: string, value: string, o: { item?: string | null; quote?: string | null; confidence?: string; accepted?: number | null; person?: string } = {}) {
  const f = id('f');
  const itemId = o.item === undefined ? await item() : o.item;
  await db.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id, research_item_id, quote, confidence, accepted, person_id, created_at, updated_at)
    VALUES (${f}, ${type}, ${value}, ${s}, ${itemId}, ${o.quote ?? null}, ${o.confidence ?? 'medium'}, ${o.accepted ?? null}, ${o.person ?? null}, ${NOW}, ${NOW})`);
  return f;
}
async function link(from: string, to: string, type: string, o: { confidence?: string; sourceFact?: string } = {}) {
  const l = id('l');
  await db.run(sql`INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, source_fact_id, confidence, created_at) VALUES (${l}, ${from}, ${to}, ${type}, ${o.sourceFact ?? null}, ${o.confidence ?? 'medium'}, ${NOW})`);
  return l;
}
const codes = (xs: Array<{ code: string }>) => xs.map((x) => x.code);

describe('reviewFactsheet', () => {
  it('a clean factsheet has no blocking issues', async () => {
    const s = await sheet();
    await fact(s, 'birth_date', '1850', { quote: 'born 1850' });
    const r = await reviewFactsheet(db, s);
    expect(r.blocking).toEqual([]);
  });

  it('blocks a fact without a source and a quote that is not in the excerpt', async () => {
    const s = await sheet();
    const a = await fact(s, 'birth_place', 'Testovka', { item: null });
    const b = await fact(s, 'birth_date', '1850', { quote: 'born in 1851' });
    await fact(s, 'sex', 'M', { quote: 'son  of Ivan' }); // whitespace ignored: fine
    const r = await reviewFactsheet(db, s);
    expect(r.blocking.map((i) => [i.code, i.factId]).sort()).toEqual([['fact_without_source', a], ['quote_not_in_source', b]].sort());
    expect(r.blocking).toHaveLength(2);
  });

  it('ignores rejected facts', async () => {
    const s = await sheet();
    await fact(s, 'birth_place', 'Testovka', { item: null, accepted: 0 });
    expect((await reviewFactsheet(db, s)).blocking).toEqual([]);
  });

  it('blocks an unresolved conflict and lets a resolved one through', async () => {
    const s = await sheet();
    await fact(s, 'birth_date', '1850');
    await fact(s, 'birth_date', '1860');
    expect(codes((await reviewFactsheet(db, s)).blocking)).toContain('unresolved_conflict');
    await db.run(sql`UPDATE research_facts SET accepted = 1 WHERE factsheet_id = ${s} AND fact_value = '1850'`);
    await db.run(sql`UPDATE research_facts SET accepted = 0 WHERE factsheet_id = ${s} AND fact_value = '1860'`);
    expect(codes((await reviewFactsheet(db, s)).blocking)).not.toContain('unresolved_conflict');
  });

  it('blocks impossible dates and warns on unlikely ones', async () => {
    const dead = await sheet();
    await fact(dead, 'birth_date', '1850');
    await fact(dead, 'death_date', '1840');
    expect(codes((await reviewFactsheet(db, dead)).blocking)).toContain('date_died_after_birth');
    const old = await sheet();
    await fact(old, 'birth_date', '1700');
    await fact(old, 'death_date', '1830');
    expect(codes((await reviewFactsheet(db, old)).blocking)).toContain('date_age_at_death');
    const old2 = await sheet();
    await fact(old2, 'birth_date', '1700');
    await fact(old2, 'death_date', '1803');
    const r = await reviewFactsheet(db, old2);
    expect(r.blocking).toEqual([]);
    expect(codes(r.warnings)).toContain('date_age_at_death');
    const bride = await sheet();
    await fact(bride, 'birth_date', '1850');
    await fact(bride, 'marriage_date', '1858');
    expect(codes((await reviewFactsheet(db, bride)).blocking)).toContain('date_married_before_12');
  });

  it('checks dates across parent_child and spouse links', async () => {
    const parent = await sheet('Parent');
    const child = await sheet('Child');
    await fact(parent, 'birth_date', '1880');
    await fact(child, 'birth_date', '1850');
    const l = await link(parent, child, 'parent_child');
    const r = await reviewFactsheet(db, child);
    const issue = r.blocking.find((i) => i.code === 'link_parent_born_before_child');
    expect(issue?.linkId).toBe(l);
    expect(codes((await reviewFactsheet(db, parent)).blocking)).toContain('link_parent_born_before_child');

    const fine = await sheet('Fine parent');
    await fact(fine, 'birth_date', '1820');
    const child2 = await sheet('Child 2');
    await fact(child2, 'birth_date', '1850');
    await link(fine, child2, 'parent_child');
    expect((await reviewFactsheet(db, child2)).blocking.filter((i) => i.code.startsWith('link_parent'))).toEqual([]);

    const bride = await sheet('Bride');
    const groom = await sheet('Groom');
    await fact(bride, 'birth_date', '1850');
    await fact(bride, 'marriage_date', '1856');
    await fact(groom, 'birth_date', '1840');
    await link(bride, groom, 'spouse');
    expect(codes((await reviewFactsheet(db, groom)).blocking)).toContain('link_married_before_12');
  });

  it('warns about a link no fact supports, and not when a fact names the other side', async () => {
    const parent = await sheet('Ivan Testov');
    const child = await sheet('Pyotr Testov');
    const bare = await link(parent, child, 'parent_child');
    expect((await reviewFactsheet(db, child)).warnings.find((i) => i.code === 'link_unsupported')?.linkId).toBe(bare);
    await fact(child, 'parent_name', 'Ivan Testov', { quote: 'son of Ivan' });
    expect(codes((await reviewFactsheet(db, child)).warnings)).not.toContain('link_unsupported');

    const a = await sheet('Anna Probnova');
    const b = await sheet('Karl Probnov');
    const evidence = await fact(a, 'other', 'married Karl');
    await link(a, b, 'spouse', { sourceFact: evidence });
    expect(codes((await reviewFactsheet(db, a)).warnings)).not.toContain('link_unsupported');
  });

  it('blocks a parent known only from the patronymic, when the quote does not say parent', async () => {
    const s = await sheet('Pyotr Ivanovich Testov');
    await fact(s, 'given_name', 'Pyotr Ivanovich');
    await fact(s, 'surname', 'Testov');
    const f = await fact(s, 'parent_name', 'Ivan', { quote: 'Pyotr Ivanovich Testov', confidence: 'high' });
    const r = await reviewFactsheet(db, s);
    expect(r.blocking.find((i) => i.code === 'patronymic_only_parent')?.factId).toBe(f);
  });

  it('does not block when the quote names a parent, or when the fact is low', async () => {
    const s = await sheet('Pyotr Ivanovich Testov');
    await fact(s, 'given_name', 'Pyotr Ivanovich');
    await fact(s, 'surname', 'Testov');
    await fact(s, 'parent_name', 'Ivan', { quote: 'son of Ivan', confidence: 'medium' });
    expect(codes((await reviewFactsheet(db, s)).blocking)).not.toContain('patronymic_only_parent');
    const t = await sheet('Pyotr Ivanovich Testov');
    await fact(t, 'given_name', 'Pyotr Ivanovich');
    await fact(t, 'parent_name', 'Ivan', { quote: 'Pyotr Ivanovich', confidence: 'low' });
    expect(codes((await reviewFactsheet(db, t)).blocking)).not.toContain('patronymic_only_parent');
  });

  it('only warns when the patronymic fact has no quote', async () => {
    const s = await sheet('Pyotr Ivanovich Testov');
    await fact(s, 'given_name', 'Pyotr Ivanovich');
    await fact(s, 'parent_name', 'Ivan');
    const r = await reviewFactsheet(db, s);
    expect(codes(r.blocking)).not.toContain('patronymic_only_parent');
    expect(codes(r.warnings)).toContain('patronymic_maybe_parent');
  });

  it('blocks a parent_child link that rests on the patronymic alone', async () => {
    const parent = await sheet('Ivan Testov');
    const child = await sheet('Pyotr Ivanovich Testov');
    await fact(child, 'given_name', 'Pyotr Ivanovich');
    await fact(child, 'surname', 'Testov');
    await fact(child, 'parent_name', 'Ivan', { quote: 'Pyotr Ivanovich Testov', confidence: 'low' });
    const l = await link(parent, child, 'parent_child', { confidence: 'medium' });
    const r = await reviewFactsheet(db, parent);
    expect(r.blocking.find((i) => i.code === 'patronymic_only_link')?.linkId).toBe(l);
  });

  it('warns about a confidence above the sources, and a look-alike in the tree (without the name)', async () => {
    const s = await sheet('Anna Zzprobova');
    await fact(s, 'birth_date', '1850', { quote: 'born 1850', confidence: 'high' });
    const r = await reviewFactsheet(db, s);
    expect(codes(r.warnings)).toContain('confidence_above_sources');

    await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES ('p-dup', 'F', 0, ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES ('n-dup', 'p-dup', 'Anna', 'Zzprobova', 1, ${NOW})`);
    await db.run(sql`INSERT INTO events (id, event_type, date_original, person_id, created_at, updated_at) VALUES ('e-dup', 'birth', '1850', 'p-dup', ${NOW}, ${NOW})`);
    const { refreshSummary } = await import('@ancstra/db');
    await refreshSummary(db, 'p-dup');
    const t = await sheet('Anna Zzprobova');
    await fact(t, 'given_name', 'Anna');
    await fact(t, 'surname', 'Zzprobova');
    await fact(t, 'birth_date', '1850');
    const r2 = await reviewFactsheet(db, t);
    const dup = r2.warnings.find((i) => i.code === 'likely_duplicate');
    expect(dup?.personId).toBe('p-dup');
    expect(dup?.message).not.toContain('Zzprobova');
    expect(r2.blocking.filter((i) => i.code === 'likely_duplicate')).toEqual([]);
  });

  it('blocks a factsheet tied to a person who may be living, and says nothing else about it', async () => {
    await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES ('p-live', 'M', 1, ${NOW}, ${NOW})`);
    const s = await sheet('Someone');
    await fact(s, 'birth_date', '1960', { person: 'p-live', item: null });
    const r = await reviewFactsheet(db, s);
    expect(r.blocking.map((i) => i.code)).toEqual(['linked_to_living_person']);
    expect(r.blocking[0].personId).toBe('p-live');
    expect(r.warnings).toEqual([]);

    const t = await sheet('Child of someone');
    const l = await link(s, t, 'parent_child');
    const rt = await reviewFactsheet(db, t);
    expect(rt.blocking.find((i) => i.code === 'linked_to_living_person')?.linkId).toBe(l);
  });
});
