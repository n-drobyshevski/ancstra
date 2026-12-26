import { describe, it, expect, beforeEach } from 'vitest';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import { detectFactsheetConflicts, isFactsheetPromotable, resolveFactsheetConflict } from '../../factsheets/validation';
import { listFactsheetsWithCounts } from '../../factsheets/queries';
import { analyzeFacts, MULTI_VALUED_TYPES } from '../../facts/conflict-rules';

const DDL = `
  CREATE TABLE persons (id TEXT PRIMARY KEY);
  CREATE TABLE factsheets (
    id TEXT PRIMARY KEY, title TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'person', status TEXT NOT NULL DEFAULT 'draft', notes TEXT,
    promoted_person_id TEXT, promoted_at TEXT, cluster_promotion_id TEXT, created_thread_id TEXT,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE factsheet_links (
    id TEXT PRIMARY KEY, from_factsheet_id TEXT NOT NULL, to_factsheet_id TEXT NOT NULL
  );
  CREATE TABLE research_facts (
    id TEXT PRIMARY KEY, person_id TEXT, fact_type TEXT NOT NULL, fact_value TEXT NOT NULL,
    fact_date_sort INTEGER, research_item_id TEXT, source_citation_id TEXT, factsheet_id TEXT,
    accepted INTEGER, confidence TEXT NOT NULL DEFAULT 'medium', contested INTEGER NOT NULL DEFAULT 0,
    provenance TEXT NOT NULL DEFAULT 'derived', extraction_method TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
`;

let db: TestCentralDb;
let counter = 0;

beforeEach(() => {
  db = createTestCentralDb();
  (db.$client as unknown as { ['exec']: (s: string) => void })['exec'](DDL);
  counter = 0;
});

type F = [type: string, value: string, item?: string | null, accepted?: 0 | 1 | null];

function sheet(facts: F[], status = 'ready'): string {
  const id = `fs-${++counter}`;
  db.$client.prepare(`INSERT INTO factsheets (id, title, status, created_by, created_at, updated_at) VALUES (?, 'T', ?, 'u', 'now', 'now')`).run(id, status);
  facts.forEach(([type, value, item = null, accepted = null], i) => {
    db.$client
      .prepare(`INSERT INTO research_facts (id, fact_type, fact_value, research_item_id, factsheet_id, accepted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'now', 'now')`)
      .run(`${id}-f${String(i).padStart(2, '0')}`, type, value, item, id, accepted);
  });
  return id;
}

const conflictTypes = async (id: string) => (await detectFactsheetConflicts(db as never, id)).map((c) => c.factType);

describe('detectFactsheetConflicts with the shared rules', () => {
  it('lets a father and a mother be two parents, not a conflict', async () => {
    const id = sheet([['parent_name', 'Pavel Testov'], ['parent_name', 'Anna Testova']]);
    expect(await conflictTypes(id)).toEqual([]);
    expect((await isFactsheetPromotable(db as never, id)).promotable).toBe(true);
  });

  it('blocks promotion with three different parents', async () => {
    const id = sheet([['parent_name', 'Pavel Testov'], ['parent_name', 'Anna Testova'], ['parent_name', 'Nikolai Testov']]);
    expect(await conflictTypes(id)).toEqual(['parent_name']);
    const check = await isFactsheetPromotable(db as never, id);
    expect(check.promotable).toBe(false);
    expect(check.blockers[0]).toMatch(/Unresolved conflict for parent_name/);
  });

  it('treats "1903" and "abt 1903" as compatible: promotable, with the pair reported', async () => {
    const id = sheet([['birth_date', '1903'], ['birth_date', 'abt 1903']]);
    expect(await conflictTypes(id)).toEqual([]);
    const check = await isFactsheetPromotable(db as never, id);
    expect(check.promotable).toBe(true);
    expect(check.compatible.map((p) => p.facts.map((f) => f.factValue))).toEqual([['1903', 'abt 1903']]);
  });

  it('still blocks "1903" against "1911"', async () => {
    const id = sheet([['birth_date', '1903'], ['birth_date', '1911']]);
    expect((await isFactsheetPromotable(db as never, id)).promotable).toBe(false);
  });

  it('does not rewrite stored values', async () => {
    const id = sheet([['birth_date', '1903'], ['birth_date', 'abt 1903'], ['birth_place', 'д. Тестовка'], ['birth_place', 'Тестовка']]);
    await isFactsheetPromotable(db as never, id);
    const values = db.$client.prepare('SELECT fact_value FROM research_facts ORDER BY id').all().map((r: any) => r.fact_value);
    expect(values).toEqual(['1903', 'abt 1903', 'д. Тестовка', 'Тестовка']);
  });

  it('keeps a conflict resolvable the way it was: accept one, reject the rest', async () => {
    const id = sheet([['birth_date', '1903'], ['birth_date', '1911']]);
    await resolveFactsheetConflict(db as never, `${id}-f00`, [`${id}-f01`]);
    expect((await isFactsheetPromotable(db as never, id)).promotable).toBe(true);
  });

  it('reads two marriages from two documents as two marriages', async () => {
    const id = sheet([
      ['spouse_name', 'Anna Sampleova', 'doc-1'], ['marriage_date', '1872', 'doc-1'],
      ['spouse_name', 'Maria Exampleova', 'doc-2'], ['marriage_date', '1881', 'doc-2'],
    ]);
    expect(await conflictTypes(id)).toEqual([]);
  });
});

describe('listFactsheetsWithCounts conflictCount', () => {
  it('counts real unresolved conflicts, not unreviewed facts', async () => {
    const clean = sheet([['name', 'Jan Testov'], ['birth_date', '1903'], ['birth_date', 'abt 1903'], ['parent_name', 'A B'], ['parent_name', 'C D']], 'draft');
    const one = sheet([['birth_date', '1903'], ['birth_date', '1911'], ['death_date', '1950']], 'draft');
    const resolved = sheet([['birth_date', '1903', null, 1], ['birth_date', '1911', null, 0]], 'draft');
    const rows = await listFactsheetsWithCounts(db as never);
    const count = (id: string) => rows.find((r) => r.id === id)!.conflictCount;
    expect(count(clean)).toBe(0);
    expect(count(one)).toBe(1);
    expect(count(resolved)).toBe(0);
  });
});

/**
 * The old rule: any single-valued type with two different stored values is a
 * conflict. Whatever the old rule called clean must stay clean under the
 * shared rules; the only new conflicts allowed are ones the old rule had too.
 */
const oldHasConflict = (facts: F[]) => {
  const byType = new Map<string, Set<string>>();
  for (const [type, value] of facts) {
    if ((MULTI_VALUED_TYPES as readonly string[]).includes(type)) continue;
    byType.set(type, (byType.get(type) ?? new Set()).add(value));
  }
  return [...byType.values()].some((v) => v.size > 1);
};

const SCENARIOS: Array<{ name: string; facts: F[] }> = [
  { name: 'empty', facts: [] },
  { name: 'one fact of each type', facts: [['name', 'Jan Testov'], ['birth_date', '1903'], ['birth_place', 'Testville'], ['death_date', '1950'], ['religion', 'Orthodox']] },
  { name: 'identical duplicates', facts: [['birth_date', '1903'], ['birth_date', '1903'], ['name', 'Jan Testov'], ['name', 'Jan Testov']] },
  { name: 'a residence list', facts: [['residence', 'Testville'], ['residence', 'Exampleburg'], ['occupation', 'miller'], ['occupation', 'farmer']] },
  { name: 'children and siblings', facts: [['child_name', 'A'], ['child_name', 'B'], ['child_name', 'C'], ['sibling_name', 'D'], ['sibling_name', 'E'], ['other', 'x'], ['other', 'y']] },
  { name: 'one parent', facts: [['parent_name', 'Pavel Testov']] },
  { name: 'two parents', facts: [['parent_name', 'Pavel Testov'], ['parent_name', 'Anna Testova']] },
  { name: 'the same parent twice', facts: [['parent_name', 'Pavel Testov'], ['parent_name', 'Pavel Testov']] },
  { name: 'one spouse, one date', facts: [['spouse_name', 'Anna S'], ['marriage_date', '1872', 'd1'], ['marriage_place', 'Testville', 'd1']] },
  { name: 'one spouse, same date twice', facts: [['spouse_name', 'Anna S', 'd1'], ['marriage_date', '1872', 'd1'], ['marriage_date', '1872', 'd2']] },
  { name: 'identical values from different cases', facts: [['name', 'Jan Testov'], ['name', 'jan testov']] },
  { name: 'identical dates from different spellings', facts: [['birth_date', '12 Mar 1903'], ['birth_date', '12 MAR 1903']] },
  { name: 'place with and without a prefix', facts: [['birth_place', 'д. Тестовка'], ['birth_place', 'Тестовка']] },
  { name: 'year and a qualified year', facts: [['birth_date', '1903'], ['birth_date', 'abt 1903'], ['birth_date', 'около 1903'], ['birth_date', 'c. 1903']] },
  { name: 'year and a full date', facts: [['death_date', '1950'], ['death_date', '3 Jun 1950']] },
  { name: 'two spouses, two documents', facts: [['spouse_name', 'Anna S', 'd1'], ['marriage_date', '1872', 'd1'], ['spouse_name', 'Maria E', 'd2'], ['marriage_date', '1881', 'd2']] },
  { name: 'two marriages with different places', facts: [['spouse_name', 'Anna S', 'd1'], ['marriage_place', 'Testville', 'd1'], ['spouse_name', 'Maria E', 'd2'], ['marriage_place', 'Exampleburg', 'd2']] },
  { name: 'three parents', facts: [['parent_name', 'A'], ['parent_name', 'B'], ['parent_name', 'C']] },
  { name: 'two different birth years', facts: [['birth_date', '1903'], ['birth_date', '1911']] },
  { name: 'two different places', facts: [['birth_place', 'Testville'], ['birth_place', 'Exampleburg']] },
  { name: 'two different names', facts: [['name', 'Jan Testov'], ['name', 'Ivan Testov']] },
  { name: 'same spouse, different marriage years', facts: [['spouse_name', 'Anna S', 'd1'], ['marriage_date', '1872', 'd1'], ['spouse_name', 'Anna S', 'd2'], ['marriage_date', '1875', 'd2']] },
  { name: 'one document, two marriage dates', facts: [['spouse_name', 'Anna S', 'd1'], ['marriage_date', '1872', 'd1'], ['marriage_date', '1875', 'd1']] },
  { name: 'unreadable dates', facts: [['birth_date', 'late 1800s'], ['birth_date', 'early 1900s']] },
  { name: 'rejected duplicate', facts: [['birth_date', '1903', null, 1], ['birth_date', '1911', null, 0]] },
];

describe('fixture: the shared rules never add a conflict the old rule did not have', () => {
  const rows = SCENARIOS.map((s) => ({
    name: s.name,
    old: oldHasConflict(s.facts),
    now: analyzeFacts(s.facts.map(([factType, factValue, researchItemId], i) => ({ id: `f${i}`, factType, factValue, researchItemId: researchItemId ?? null }))).conflicts.length > 0,
  }));

  it.each(rows)('$name: old=$old now=$now', ({ old, now }) => {
    if (!old) expect(now).toBe(false);
  });

  it('reports which scenarios stop being conflicts, and that none start', () => {
    const newlyConflicting = rows.filter((r) => !r.old && r.now).map((r) => r.name);
    const relaxed = rows.filter((r) => r.old && !r.now).map((r) => r.name);
    expect(newlyConflicting).toEqual([]);
    // Scenario order. What stays a conflict: three parents, different years, places and names,
    // the same spouse with different marriage years, two dates in one document, unreadable dates.
    expect(relaxed).toEqual([
      'two parents',
      'identical values from different cases',
      'identical dates from different spellings',
      'place with and without a prefix',
      'year and a qualified year',
      'year and a full date',
      'two spouses, two documents',
      'two marriages with different places',
    ]);
    expect(rows.filter((r) => r.old && r.now).map((r) => r.name)).toEqual([
      'three parents',
      'two different birth years',
      'two different places',
      'two different names',
      'same spouse, different marriage years',
      'one document, two marriage dates',
      'unreadable dates',
      'rejected duplicate', // still listed, as before; resolved because none is left unreviewed
    ]);
  });
});
