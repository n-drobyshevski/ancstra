import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import { _createPersonFromFactsheet } from '../../factsheets/promote-helpers';

let db: TestCentralDb;
let n = 0;

beforeEach(() => {
  db = createTestCentralDb();
  (db.$client as unknown as { ['exec']: (s: string) => void })['exec'](`
    CREATE TABLE persons (
      id TEXT PRIMARY KEY,
      unconfirmed INTEGER NOT NULL DEFAULT 0, living_source TEXT, ruled_out_at TEXT, ruled_out_reason TEXT, sex TEXT NOT NULL DEFAULT 'U',
      is_living INTEGER NOT NULL DEFAULT 1,
      privacy_level TEXT NOT NULL DEFAULT 'private',
      notes TEXT, created_by TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE person_names (
      id TEXT PRIMARY KEY, person_id TEXT NOT NULL,
      name_type TEXT NOT NULL DEFAULT 'birth',
      prefix TEXT, given_name TEXT NOT NULL, surname TEXT NOT NULL,
      suffix TEXT, nickname TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE research_facts (
      id TEXT PRIMARY KEY, person_id TEXT, fact_type TEXT NOT NULL,
      fact_value TEXT NOT NULL, fact_date_sort INTEGER,
      research_item_id TEXT, source_citation_id TEXT, factsheet_id TEXT,
      accepted INTEGER, confidence TEXT NOT NULL DEFAULT 'medium',
      extraction_method TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
});

afterEach(() => db.$client.close());

type F = [type: string, value: string, extra?: { confidence?: string; accepted?: number | null }];

async function promote(facts: F[]) {
  const now = new Date().toISOString();
  for (const [type, value, extra] of facts) {
    await db.run(sql`
      INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id, confidence, accepted, created_at, updated_at)
      VALUES (${`f${++n}`}, ${type}, ${value}, 'fs1', ${extra?.confidence ?? 'medium'}, ${extra?.accepted ?? null}, ${now}, ${now})
    `);
  }
  const personId = await _createPersonFromFactsheet(db as any, 'fs1', 'user-1', now);
  const name = await db.get<{ given_name: string; surname: string }>(
    sql`SELECT given_name, surname FROM person_names WHERE person_id = ${personId}`,
  );
  const person = await db.get<{ sex: string }>(sql`SELECT sex FROM persons WHERE id = ${personId}`);
  return { given: name!.given_name, surname: name!.surname, sex: person!.sex };
}

describe('_createPersonFromFactsheet: name', () => {
  it('uses given_name and surname facts as written', async () => {
    const r = await promote([['given_name', 'Pyotr Sergeevich'], ['surname', 'Testov']]);
    expect(r).toMatchObject({ given: 'Pyotr Sergeevich', surname: 'Testov' });
  });

  it('prefers the explicit facts over a name fact', async () => {
    const r = await promote([
      ['name', 'Testov Pyotr Sergeevich'],
      ['given_name', 'Pyotr Sergeevich'],
      ['surname', 'Testov'],
    ]);
    expect(r).toMatchObject({ given: 'Pyotr Sergeevich', surname: 'Testov' });
  });

  it('takes the highest-confidence fact and ignores rejected ones', async () => {
    const r = await promote([
      ['given_name', 'Wrong', { confidence: 'high', accepted: 0 }],
      ['given_name', 'Pyotr', { confidence: 'low' }],
      ['given_name', 'Petr Sergeevich', { confidence: 'high' }],
      ['surname', 'Testov'],
    ]);
    expect(r).toMatchObject({ given: 'Petr Sergeevich', surname: 'Testov' });
  });

  it('keeps a lone given_name with an empty surname', async () => {
    const r = await promote([['given_name', 'Pyotr Sergeevich']]);
    expect(r).toMatchObject({ given: 'Pyotr Sergeevich', surname: '' });
  });

  it('parses "Given /Surname/"', async () => {
    const r = await promote([['name', 'Pyotr Sergeevich /Testov/']]);
    expect(r).toMatchObject({ given: 'Pyotr Sergeevich', surname: 'Testov' });
  });

  it('parses "Given /Surname/ suffix" and a slash-only surname', async () => {
    expect(await promote([['name', 'Pyotr /Testov/ Jr']])).toMatchObject({ given: 'Pyotr', surname: 'Testov' });
  });

  it('keeps the old split for a plain name', async () => {
    const r = await promote([['name', 'Pyotr Testov']]);
    expect(r).toMatchObject({ given: 'Pyotr', surname: 'Testov' });
  });

  it('falls back to Unknown without any name fact', async () => {
    expect(await promote([['birth_date', '1850']])).toMatchObject({ given: 'Unknown', surname: '' });
  });
});

describe('_createPersonFromFactsheet: sex', () => {
  it('uses a sex fact', async () => {
    expect((await promote([['name', 'Anna Testova'], ['sex', 'F']])).sex).toBe('F');
  });
  it('is U without a sex fact', async () => {
    expect((await promote([['name', 'Anna Testova']])).sex).toBe('U');
  });
  it('ignores a rejected or invalid sex fact', async () => {
    expect((await promote([['sex', 'F', { accepted: 0 }]])).sex).toBe('U');
    expect((await promote([['sex', 'maybe']])).sex).toBe('U');
  });
});
