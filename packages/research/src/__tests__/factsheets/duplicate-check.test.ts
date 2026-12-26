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
  `);
});

afterEach(() => db.$client.close());

async function addFact(type: string, value: string) {
  await db.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id) VALUES (${`f${++n}`}, ${type}, ${value}, 'fs1')`);
}
async function addPerson(id: string, given: string, surname: string) {
  await db.run(sql`INSERT INTO person_summary (person_id, given_name, surname) VALUES (${id}, ${given}, ${surname})`);
}

describe('checkDuplicates with name facts', () => {
  it('builds the name from given_name + surname facts', async () => {
    await addPerson('p1', 'Pyotr Sergeevich', 'Testov');
    await addFact('given_name', 'Pyotr Sergeevich');
    await addFact('surname', 'Testov');
    const matches = await checkDuplicates(db as any, 'fs1');
    expect(matches.map((m) => m.personId)).toEqual(['p1']);
    expect(matches[0].matchedFields).toContain('name (exact)');
  });

  it('reads "Given /Surname/" without the slashes', async () => {
    await addPerson('p1', 'Pyotr Sergeevich', 'Testov');
    await addFact('name', 'Pyotr Sergeevich /Testov/');
    const matches = await checkDuplicates(db as any, 'fs1');
    expect(matches[0]?.matchedFields).toContain('name (exact)');
  });

  it('still matches a plain name fact', async () => {
    await addPerson('p1', 'Pyotr', 'Testov');
    await addFact('name', 'Pyotr Testov');
    expect((await checkDuplicates(db as any, 'fs1')).map((m) => m.personId)).toEqual(['p1']);
  });

  it('does not match a different person', async () => {
    await addPerson('p2', 'Ivan', 'Probnov');
    await addFact('given_name', 'Pyotr Sergeevich');
    await addFact('surname', 'Testov');
    expect(await checkDuplicates(db as any, 'fs1')).toEqual([]);
  });

  it('says who was marked as not ours, and why', async () => {
    await addPerson('p1', 'Pyotr', 'Testov');
    await addPerson('p2', 'Pyotr', 'Testov');
    await db.run(sql`INSERT INTO persons (id, ruled_out_at, ruled_out_reason) VALUES ('p1', NULL, NULL), ('p2', '2026-01-01', 'Another village')`);
    await addFact('given_name', 'Pyotr');
    await addFact('surname', 'Testov');
    const by = new Map((await checkDuplicates(db as any, 'fs1')).map((m) => [m.personId, m.notOurs]));
    expect(by).toEqual(new Map([['p1', undefined], ['p2', { reason: 'Another village' }]]));
  });
});
