import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import { checkDuplicates } from '../../factsheets/duplicate-check';

let db: TestCentralDb;
let n = 0;

beforeEach(() => {
  db = createTestCentralDb();
  (db.$client as unknown as { ['exec']: (s: string) => void })['exec'](`
    CREATE TABLE research_facts (
      id TEXT PRIMARY KEY, fact_type TEXT NOT NULL, fact_value TEXT NOT NULL,
      factsheet_id TEXT, accepted INTEGER, confidence TEXT NOT NULL DEFAULT 'medium'
    );
    CREATE TABLE persons (id TEXT PRIMARY KEY, ruled_out_at TEXT, ruled_out_reason TEXT);
    CREATE TABLE person_summary (
      person_id TEXT PRIMARY KEY, given_name TEXT NOT NULL DEFAULT '', surname TEXT NOT NULL DEFAULT '',
      sex TEXT NOT NULL DEFAULT 'U', is_living INTEGER NOT NULL DEFAULT 0, birth_date TEXT, death_date TEXT, birth_place TEXT
    );
    CREATE TABLE person_names (id TEXT PRIMARY KEY, person_id TEXT, given_name TEXT, surname TEXT, is_primary INTEGER);
    CREATE TABLE families (id TEXT PRIMARY KEY, partner1_id TEXT, partner2_id TEXT, deleted_at TEXT);
    CREATE TABLE children (id TEXT PRIMARY KEY, family_id TEXT, person_id TEXT);
  `);
});
afterEach(() => db.$client.close());

const fact = (type: string, value: string) => db.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id) VALUES (${`f${++n}`}, ${type}, ${value}, 'fs1')`);
const person = (id: string, given: string, surname: string, p: { living?: boolean; birth?: string } = {}) =>
  db.run(sql`INSERT INTO person_summary (person_id, given_name, surname, is_living, birth_date) VALUES (${id}, ${given}, ${surname}, ${p.living ? 1 : 0}, ${p.birth ?? null})`);
const name = (id: string, given: string, surname: string) =>
  db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary) VALUES (${`n-${id}`}, ${id}, ${given}, ${surname}, 1)`);

describe('checkDuplicates explanation', () => {
  it('finds a reordered name and explains it with field names', async () => {
    await person('p1', 'Pyotr Sergeevich', 'Testov', { birth: '1850' });
    await fact('name', 'Testov Pyotr');
    await fact('birth_date', '1850');
    const [m] = await checkDuplicates(db as any, 'fs1');
    expect(m.personId).toBe('p1');
    expect(m.matched).toEqual(['name', 'birth_date']);
    expect(m.missing).toEqual(expect.arrayContaining(['birth_place', 'death_date', 'patronymic']));
    expect(m.contradicts).toEqual([]);
    expect(m.matchedFields).toEqual(expect.arrayContaining(['birth_date']));
    expect(m.details?.join(' ')).toContain('1850');
  });

  it('a living match carries no details (values stay out)', async () => {
    await person('p1', 'Pyotr', 'Testov', { living: true, birth: '1850' });
    await fact('given_name', 'Pyotr');
    await fact('surname', 'Testov');
    await fact('birth_date', '1850');
    const [m] = await checkDuplicates(db as any, 'fs1');
    expect(m.living).toBe(true);
    expect(m.details).toBeUndefined();
  });

  it('a named parent that the tree knows too adds evidence; a name alone stays weak', async () => {
    await person('p1', 'Ivan', 'Testov');
    await person('father', 'Pyotr', 'Testov');
    await name('father', 'Pyotr', 'Testov');
    await db.run(sql`INSERT INTO families (id, partner1_id) VALUES ('fam', 'father')`);
    await db.run(sql`INSERT INTO children (id, family_id, person_id) VALUES ('c1', 'fam', 'p1')`);
    await fact('given_name', 'Ivan');
    await fact('surname', 'Testov');
    const alone = await checkDuplicates(db as any, 'fs1');
    expect(alone.find((m) => m.personId === 'p1')!.score).toBeLessThan(0.5);
    await fact('parent_name', 'Pyotr Testov');
    const withParent = (await checkDuplicates(db as any, 'fs1')).find((m) => m.personId === 'p1')!;
    expect(withParent.matched).toEqual(['name', 'relatives']);
    expect(withParent.score).toBeCloseTo(0.5, 5);
    expect(withParent.score).toBeLessThan(0.95);
  });

  it('a father and son with one name are told apart by their birth dates', async () => {
    await person('son', 'Ivan', 'Testov', { birth: '1875' });
    await fact('given_name', 'Ivan');
    await fact('surname', 'Testov');
    await fact('birth_date', '1850');
    const [m] = await checkDuplicates(db as any, 'fs1');
    expect(m.contradicts).toContain('birth_date');
    expect(m.score).toBeLessThan(0.55);
  });
});
