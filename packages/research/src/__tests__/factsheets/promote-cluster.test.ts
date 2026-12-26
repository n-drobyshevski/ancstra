import { describe, it, expect, beforeEach } from 'vitest';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import { rebuildAllSummaries, rebuildClosureTable } from '@ancstra/db';
import { promoteFactsheetCluster, promoteSingleFactsheet } from '../../factsheets/promote';
import { ClusterFamilyError } from '../../factsheets/cluster-families';
import { getClusterMembership } from '../../factsheets/cluster';
import { unmergeFactsheetCluster } from '../../factsheets/unmerge-cluster';
import { DERIVED_TABLES_DDL } from './derived-tables';

/**
 * Bundle D 2026-05-25 — `promoteFactsheetCluster` stamps `cluster_promotion_id`
 * and is atomic across phase-1 (promote members) + phase-2 (wire families/children).
 *
 * Bootstrap mirrors the canonical pattern from `cluster.test.ts`.
 * All tables required by `_promoteSingleFactsheetInTransaction` and phase-2 are
 * included. The atomicity DDL variant omits DEFAULT on
 * `children.relationship_to_parent1` to make phase-2 fail with a NOT NULL
 * constraint — since phase-1 never writes to `children`, this cleanly tests
 * that the whole outer transaction is rolled back.
 */

// ---------------------------------------------------------------------------
// Normal DDL — used by the "stamps UUID" test (full happy-path schema).
// ---------------------------------------------------------------------------

const NORMAL_DDL = `
  CREATE TABLE persons (
    id TEXT PRIMARY KEY,
    unconfirmed INTEGER NOT NULL DEFAULT 0, living_source TEXT, ruled_out_at TEXT, ruled_out_reason TEXT,
    sex TEXT NOT NULL DEFAULT 'U',
    is_living INTEGER NOT NULL DEFAULT 1,
    privacy_level TEXT NOT NULL DEFAULT 'private',
    notes TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE person_names (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    name_type TEXT NOT NULL DEFAULT 'birth',
    prefix TEXT,
    given_name TEXT NOT NULL,
    surname TEXT NOT NULL,
    suffix TEXT,
    nickname TEXT,
    is_primary INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    family_id TEXT,
    event_type TEXT NOT NULL,
    source_factsheet_id TEXT,
    date_original TEXT,
    date_sort INTEGER,
    date_modifier TEXT DEFAULT 'exact',
    date_end_sort INTEGER,
    place_text TEXT,
    contested INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE sources (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    repository_url TEXT,
    source_type TEXT NOT NULL DEFAULT 'other',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE relationship_justifications (id TEXT PRIMARY KEY, source_citation_id TEXT);
  CREATE TABLE source_citations (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES sources(id),
    person_id TEXT,
    confidence TEXT NOT NULL DEFAULT 'medium',
    created_at TEXT NOT NULL
  );
  CREATE TABLE research_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT,
    discovery_method TEXT NOT NULL DEFAULT 'search',
    status TEXT NOT NULL DEFAULT 'collected',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    promoted_source_id TEXT
  );
  CREATE TABLE research_facts (
    id TEXT PRIMARY KEY,
    person_id TEXT,
    fact_type TEXT NOT NULL,
    fact_value TEXT NOT NULL,
    fact_date_sort INTEGER,
    factsheet_id TEXT,
    source_citation_id TEXT,
    research_item_id TEXT,
    accepted INTEGER,
    confidence TEXT NOT NULL DEFAULT 'medium',
    contested INTEGER NOT NULL DEFAULT 0,
    provenance TEXT NOT NULL DEFAULT 'derived',
    extraction_method TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE factsheets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'person',
    status TEXT NOT NULL DEFAULT 'draft',
    notes TEXT,
    promoted_person_id TEXT REFERENCES persons(id),
    promoted_at TEXT,
    cluster_promotion_id TEXT,
    created_thread_id TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE factsheet_links (
    id TEXT PRIMARY KEY,
    from_factsheet_id TEXT NOT NULL REFERENCES factsheets(id) ON DELETE CASCADE,
    to_factsheet_id TEXT NOT NULL REFERENCES factsheets(id) ON DELETE CASCADE,
    relationship_type TEXT NOT NULL,
    source_fact_id TEXT,
    confidence TEXT NOT NULL DEFAULT 'medium',
    contested INTEGER NOT NULL DEFAULT 0,
    source_handle TEXT,
    target_handle TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE families (
    id TEXT PRIMARY KEY,
    partner1_id TEXT,
    partner2_id TEXT,
    relationship_type TEXT NOT NULL DEFAULT 'unknown',
    validation_status TEXT NOT NULL DEFAULT 'confirmed',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE children (
    id TEXT PRIMARY KEY,
    family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    child_order INTEGER,
    relationship_to_parent1 TEXT NOT NULL DEFAULT 'biological',
    relationship_to_parent2 TEXT NOT NULL DEFAULT 'biological',
    validation_status TEXT NOT NULL DEFAULT 'confirmed',
    created_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE research_threads (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE research_thread_events (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    event_type TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    factsheet_id TEXT,
    person_id TEXT,
    research_item_id TEXT,
    research_fact_id TEXT,
    source_id TEXT,
    link_id TEXT,
    reason TEXT,
    payload_json TEXT,
    occurred_at TEXT NOT NULL
  );
`;

// ---------------------------------------------------------------------------
// Atomicity DDL — `children.relationship_to_parent1` has NO DEFAULT and is
// NOT NULL. Phase-2 inserts children without supplying that column, so the
// insert fails with a NOT NULL constraint. Phase-1 never touches children,
// so it would succeed on its own — proving the outer transaction rolls back
// phase-1 work too.
// ---------------------------------------------------------------------------

const ATOMICITY_DDL = `
  CREATE TABLE persons (
    id TEXT PRIMARY KEY,
    unconfirmed INTEGER NOT NULL DEFAULT 0, living_source TEXT, ruled_out_at TEXT, ruled_out_reason TEXT,
    sex TEXT NOT NULL DEFAULT 'U',
    is_living INTEGER NOT NULL DEFAULT 1,
    privacy_level TEXT NOT NULL DEFAULT 'private',
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE person_names (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL,
    name_type TEXT NOT NULL DEFAULT 'birth',
    given_name TEXT NOT NULL,
    surname TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL,
    family_id TEXT,
    event_type TEXT NOT NULL,
    source_factsheet_id TEXT,
    date_original TEXT,
    date_sort INTEGER,
    date_modifier TEXT DEFAULT 'exact',
    date_end_sort INTEGER,
    place_text TEXT,
    contested INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE sources (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    repository_url TEXT,
    source_type TEXT NOT NULL DEFAULT 'other',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE source_citations (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    person_id TEXT,
    confidence TEXT NOT NULL DEFAULT 'medium',
    created_at TEXT NOT NULL
  );
  CREATE TABLE research_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT,
    discovery_method TEXT NOT NULL DEFAULT 'search',
    status TEXT NOT NULL DEFAULT 'collected',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE research_facts (
    id TEXT PRIMARY KEY,
    person_id TEXT,
    fact_type TEXT NOT NULL,
    fact_value TEXT NOT NULL,
    fact_date_sort INTEGER,
    factsheet_id TEXT,
    source_citation_id TEXT,
    research_item_id TEXT,
    accepted INTEGER,
    confidence TEXT NOT NULL DEFAULT 'medium',
    contested INTEGER NOT NULL DEFAULT 0,
    provenance TEXT NOT NULL DEFAULT 'derived',
    extraction_method TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE factsheets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'person',
    status TEXT NOT NULL DEFAULT 'draft',
    notes TEXT,
    promoted_person_id TEXT,
    promoted_at TEXT,
    cluster_promotion_id TEXT,
    created_thread_id TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE factsheet_links (
    id TEXT PRIMARY KEY,
    from_factsheet_id TEXT NOT NULL,
    to_factsheet_id TEXT NOT NULL,
    relationship_type TEXT NOT NULL,
    source_fact_id TEXT,
    confidence TEXT NOT NULL DEFAULT 'medium',
    contested INTEGER NOT NULL DEFAULT 0,
    source_handle TEXT,
    target_handle TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE families (
    id TEXT PRIMARY KEY,
    partner1_id TEXT,
    partner2_id TEXT,
    relationship_type TEXT NOT NULL DEFAULT 'unknown',
    validation_status TEXT NOT NULL DEFAULT 'confirmed',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE children (
    id TEXT PRIMARY KEY,
    family_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    child_order INTEGER,
    -- NO DEFAULT: phase-2 omits this column → NOT NULL violation → rollback.
    relationship_to_parent1 TEXT NOT NULL,
    relationship_to_parent2 TEXT NOT NULL DEFAULT 'biological',
    validation_status TEXT NOT NULL DEFAULT 'confirmed',
    created_at TEXT NOT NULL
  );
  CREATE TABLE research_threads (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE research_thread_events (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    event_type TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    factsheet_id TEXT,
    person_id TEXT,
    research_item_id TEXT,
    research_fact_id TEXT,
    source_id TEXT,
    link_id TEXT,
    reason TEXT,
    payload_json TEXT,
    occurred_at TEXT NOT NULL
  );
`;

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

interface ClientForRaw {
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    run: (...args: unknown[]) => unknown;
    all: (...args: unknown[]) => unknown[];
    get: (...args: unknown[]) => unknown;
  };
}

function rawClient(db: TestCentralDb): ClientForRaw {
  return db.$client as unknown as ClientForRaw;
}

function seedThreeFactsheets(db: TestCentralDb) {
  const c = rawClient(db);
  const ts = '2026-05-25T09:00:00.000Z';

  // Three factsheets with a name fact each — enough for promote to build a person.
  for (const id of ['f1', 'f2', 'f3']) {
    c.prepare(
      `INSERT INTO factsheets (id, title, status, created_by, created_at, updated_at)
       VALUES (?, ?, 'ready', 'u', ?, ?)`,
    ).run(id, `Sheet ${id}`, ts, ts);

    c.prepare(
      `INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id, created_at, updated_at)
       VALUES (?, 'name', ?, ?, ?, ?)`,
    ).run(`rf-${id}`, `Person ${id}`, id, ts, ts);
  }

  // Links: f1 spouse f2, f1 parent_child f3 (f1=parent, f3=child).
  c.prepare(
    `INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, created_at)
     VALUES ('lnk-spouse', 'f1', 'f2', 'spouse', ?)`,
  ).run(ts);

  c.prepare(
    `INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, created_at)
     VALUES ('lnk-parent', 'f1', 'f3', 'parent_child', ?)`,
  ).run(ts);
}

// ---------------------------------------------------------------------------
// Test suite 1: cluster_promotion_id stamped uniformly (happy path)
// ---------------------------------------------------------------------------

describe('promoteFactsheetCluster stamps cluster_promotion_id (Bundle D)', () => {
  let db: TestCentralDb;

  beforeEach(() => {
    db = createTestCentralDb();
    rawClient(db)['exec'](NORMAL_DDL + DERIVED_TABLES_DDL);
    seedThreeFactsheets(db);
  });

  it('writes the SAME cluster_promotion_id UUID across all 3 member factsheets', async () => {
    const result = await promoteFactsheetCluster(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      db as any,
      'f1',
      'user-1',
    );

    expect(result.results).toHaveLength(3);

    const memberships = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      getClusterMembership(db as any, 'f1'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      getClusterMembership(db as any, 'f2'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      getClusterMembership(db as any, 'f3'),
    ]);

    // All three should resolve to 'precise'.
    for (const m of memberships) {
      expect(m.kind).toBe('precise');
    }

    const cids = memberships.map((m) =>
      m.kind === 'precise' ? m.clusterPromotionId : null,
    );

    // All three share the same UUID.
    expect(cids[0]).toBe(cids[1]);
    expect(cids[1]).toBe(cids[2]);

    // And it conforms to UUID v4 format.
    expect(cids[0]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it('also wires families + children in the same transaction (sanity check)', async () => {
    await promoteFactsheetCluster(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      db as any,
      'f1',
      'user-1',
    );

    const c = rawClient(db);
    const fams = c.prepare('SELECT COUNT(*) AS n FROM families').get() as { n: number };
    const chld = c.prepare('SELECT COUNT(*) AS n FROM children').get() as { n: number };

    // f1-spouse-f2 creates 1 family; f1-parent_child-f3 reuses that family + 1 child.
    expect(fams.n).toBe(1);
    expect(chld.n).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Test suite 2: atomicity — phase-2 failure rolls back phase-1 work
// ---------------------------------------------------------------------------

describe('promoteFactsheetCluster atomicity (Bundle D)', () => {
  let db: TestCentralDb;

  beforeEach(() => {
    db = createTestCentralDb();
    // ATOMICITY_DDL: children.relationship_to_parent1 has NO default → NOT NULL
    // constraint fires when phase-2 tries to insert a children row.
    rawClient(db)['exec'](ATOMICITY_DDL);
    seedThreeFactsheets(db);
  });

  it('atomic: phase-2 failure rolls back phase-1 promotes', async () => {
    // The ATOMICITY_DDL intentionally breaks phase-2 child inserts (NOT NULL on
    // relationship_to_parent1 with no default). Because the f1-parent_child-f3
    // link triggers a children insert, the whole transaction must roll back.
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      promoteFactsheetCluster(db as any, 'f1', 'user-1'),
    ).rejects.toThrow();

    // None of the factsheets should have been stamped or marked promoted.
    const memberships = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      getClusterMembership(db as any, 'f1'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      getClusterMembership(db as any, 'f2'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      getClusterMembership(db as any, 'f3'),
    ]);

    for (const m of memberships) {
      expect(m.kind).toBe('no');
    }

    // No persons, families, or children rows should have leaked through.
    const c = rawClient(db);
    const persons = c.prepare('SELECT COUNT(*) AS n FROM persons').get() as { n: number };
    const fams = c.prepare('SELECT COUNT(*) AS n FROM families').get() as { n: number };
    const chld = c.prepare('SELECT COUNT(*) AS n FROM children').get() as { n: number };

    expect(persons.n).toBe(0);
    expect(fams.n).toBe(0);
    expect(chld.n).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Test suite 3: which families and child links come out of the links
// ---------------------------------------------------------------------------

describe('promoteFactsheetCluster families', () => {
  let db: TestCentralDb;

  beforeEach(() => {
    db = createTestCentralDb();
    rawClient(db)['exec'](NORMAL_DDL + DERIVED_TABLES_DDL);
    // The real table refuses the same child twice in one family.
    rawClient(db)['exec']('CREATE UNIQUE INDEX children_family_person ON children (family_id, person_id)');
  });

  function seed(sheets: string[], links: Array<[from: string, type: string, to: string]>) {
    const c = rawClient(db);
    const ts = '2026-05-25T09:00:00.000Z';
    for (const id of sheets) {
      c.prepare(`INSERT INTO factsheets (id, title, status, created_by, created_at, updated_at) VALUES (?, ?, 'ready', 'u', ?, ?)`)
        .run(id, id, ts, ts);
      c.prepare(`INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id, created_at, updated_at) VALUES (?, 'name', ?, ?, ?, ?)`)
        .run(`rf-${id}`, id, id, ts, ts);
    }
    links.forEach(([from, type, to], i) => {
      c.prepare(`INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, created_at) VALUES (?, ?, ?, ?, ?)`)
        .run(`l${i}`, from, to, type, ts);
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const promote = (root: string) => promoteFactsheetCluster(db as any, root, 'user-1');

  /** Every family as "partner+partner: child, child", by factsheet title. */
  function tree(): string[] {
    const c = rawClient(db);
    const name = new Map((c.prepare('SELECT id, promoted_person_id AS p FROM factsheets').all() as Array<{ id: string; p: string }>).map((r) => [r.p, r.id]));
    const kids = c.prepare('SELECT family_id AS f, person_id AS p FROM children').all() as Array<{ f: string; p: string }>;
    return (c.prepare('SELECT id, partner1_id AS a, partner2_id AS b FROM families').all() as Array<{ id: string; a: string; b: string | null }>)
      .map((f) => `${[name.get(f.a)!, f.b ? name.get(f.b)! : '-'].sort().join('+')}: ${kids.filter((k) => k.f === f.id).map((k) => name.get(k.p)).sort().join(', ')}`)
      .sort();
  }

  it('saves a married couple with a child linked to both', async () => {
    seed(['dad', 'mum', 'kid'], [['dad', 'spouse', 'mum'], ['dad', 'parent_child', 'kid'], ['mum', 'parent_child', 'kid']]);
    const result = await promote('kid');
    expect(result).toMatchObject({ personsCreated: 3, familiesCreated: 1, childLinksCreated: 1 });
    expect(tree()).toEqual(['dad+mum: kid']);
  });

  it('links the child of a second marriage to its own parents only', async () => {
    seed(['dad', 'anna', 'berta', 'kid'], [
      ['dad', 'spouse', 'anna'], ['dad', 'spouse', 'berta'], ['dad', 'parent_child', 'kid'], ['berta', 'parent_child', 'kid'],
    ]);
    const result = await promote('dad');
    expect(result).toMatchObject({ personsCreated: 4, familiesCreated: 2, childLinksCreated: 1 });
    expect(tree()).toEqual(['anna+dad: ', 'berta+dad: kid']);
  });

  it('gives a child one family when its parents are not linked to each other', async () => {
    seed(['dad', 'mum', 'kid'], [['dad', 'parent_child', 'kid'], ['mum', 'parent_child', 'kid']]);
    const result = await promote('dad');
    expect(result).toMatchObject({ familiesCreated: 1, childLinksCreated: 1 });
    expect(tree()).toEqual(['dad+mum: kid']);
  });

  it('refuses a child with three parents and writes nothing', async () => {
    seed(['dad', 'anna', 'berta', 'kid'], [['dad', 'parent_child', 'kid'], ['anna', 'parent_child', 'kid'], ['berta', 'parent_child', 'kid']]);
    const err = await promote('kid').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClusterFamilyError);
    expect((err as Error).message).toBe('"kid" is linked to 3 parents ("dad", "anna", "berta"). Remove the wrong links so that at most two remain.');
    const c = rawClient(db);
    expect((c.prepare('SELECT COUNT(*) AS n FROM persons').get() as { n: number }).n).toBe(0);
    expect((c.prepare(`SELECT COUNT(*) AS n FROM factsheets WHERE status = 'ready'`).get() as { n: number }).n).toBe(4);
  });

  /** Counts and paths must match what a full rebuild would give. */
  async function expectDerivedTablesRight() {
    const c = rawClient(db);
    const read = () => ({
      summary: c.prepare('SELECT person_id, spouse_count, child_count, parent_count FROM person_summary ORDER BY person_id').all(),
      paths: c.prepare('SELECT ancestor_id, descendant_id, depth FROM ancestor_paths WHERE depth > 0 ORDER BY 1, 2').all(),
    });
    const found = read();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await rebuildClosureTable(db as any);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await rebuildAllSummaries(db as any);
    expect(found).toEqual(read());
  }
  const people = () => (rawClient(db).prepare('SELECT COUNT(*) AS n FROM persons').get() as { n: number }).n;
  const link = (id: string, from: string, type: string, to: string) => rawClient(db)
    .prepare(`INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, created_at) VALUES (?, ?, ?, ?, '2026-05-26T09:00:00.000Z')`)
    .run(id, from, to, type);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const solo = (id: string) => promoteSingleFactsheet(db as any, { factsheetId: id, mode: 'create', userId: 'user-1', skipValidation: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unmerge = (id: string) => unmergeFactsheetCluster(db as any, { factsheetId: id, reason: 'wrong', actorId: 'user-1' });

  it('does not add anyone twice when the group is promoted again', async () => {
    seed(['dad', 'mum', 'kid'], [['dad', 'spouse', 'mum'], ['dad', 'parent_child', 'kid'], ['mum', 'parent_child', 'kid']]);
    await promote('dad');
    expect(await promote('kid')).toMatchObject({ personsCreated: 0, familiesCreated: 0, childLinksCreated: 0 });
    expect(people()).toBe(3);
    expect(tree()).toEqual(['dad+mum: kid']);
  });

  it('links new relatives to someone already in the tree, and undoing them leaves that person', async () => {
    seed(['kid', 'dad', 'mum', 'wife', 'baby'], []);
    await solo('kid');
    link('n1', 'dad', 'parent_child', 'kid');
    link('n2', 'mum', 'parent_child', 'kid');
    link('n3', 'kid', 'spouse', 'wife');
    link('n4', 'kid', 'parent_child', 'baby');
    expect(await promote('mum')).toMatchObject({ personsCreated: 4, familiesCreated: 2, childLinksCreated: 2 });
    expect(people()).toBe(5);
    expect(tree()).toEqual(['dad+mum: kid', 'kid+wife: baby']);
    await expectDerivedTablesRight();

    await unmerge('mum');
    expect(people()).toBe(1);
    expect(rawClient(db).prepare('SELECT COUNT(*) AS n FROM families').get()).toEqual({ n: 0 });
    await expectDerivedTablesRight();
  });

  it('adds a second parent found later, and undoing that keeps the first one', async () => {
    seed(['dad', 'kid', 'mum', 'gran'], [['dad', 'parent_child', 'kid']]);
    await promote('dad');
    const family = rawClient(db).prepare('SELECT id FROM families').get();
    link('n1', 'mum', 'parent_child', 'kid');
    link('n2', 'gran', 'parent_child', 'mum');
    expect(await promote('mum')).toMatchObject({ personsCreated: 2, familiesCreated: 1 });
    expect(tree()).toEqual(['-+gran: mum', 'dad+mum: kid']);
    // The family that was there is completed, not replaced.
    expect(rawClient(db).prepare('SELECT id FROM families WHERE partner2_id IS NOT NULL').get()).toEqual(family);
    await expectDerivedTablesRight();

    await unmerge('mum');
    expect(rawClient(db).prepare(`SELECT id FROM families`).all()).toEqual([family]);
    expect(tree()).toEqual(['-+dad: kid']);
    await expectDerivedTablesRight();
  });

  it('gives the new parent only to the child linked to them', async () => {
    seed(['dad', 'a', 'b', 'mum'], [['dad', 'parent_child', 'a'], ['dad', 'parent_child', 'b']]);
    await promote('dad');
    link('n1', 'mum', 'parent_child', 'a');
    await promote('mum');
    expect(tree()).toEqual(['-+dad: b', 'dad+mum: a']);
    await expectDerivedTablesRight();
  });

  it('closes a one-parent family when its only child moves to the couple', async () => {
    seed(['dad', 'mum', 'a', 'b', 'c'], [['dad', 'spouse', 'mum'], ['dad', 'parent_child', 'a'], ['mum', 'parent_child', 'a']]);
    await promote('dad');
    const c = rawClient(db);
    await solo('b');
    const id = (sheet: string) => (c.prepare('SELECT promoted_person_id AS p FROM factsheets WHERE id = ?').get(sheet) as { p: string }).p;
    c.prepare(`INSERT INTO families (id, partner1_id, created_at, updated_at) VALUES ('alone', ?, 'x', 'x')`).run(id('dad'));
    c.prepare(`INSERT INTO children (id, family_id, person_id, validation_status, created_at) VALUES ('k', 'alone', ?, 'proposed', 'x')`).run(id('b'));
    link('n1', 'mum', 'parent_child', 'b');
    link('n2', 'b', 'parent_child', 'c');
    await promote('c');
    expect(c.prepare(`SELECT deleted_at IS NOT NULL AS gone FROM families WHERE id = 'alone'`).get()).toEqual({ gone: 1 });
    // The child link moved with its review status.
    expect(c.prepare(`SELECT validation_status AS v, family_id = 'alone' AS stayed FROM children WHERE id = 'k'`).get()).toEqual({ v: 'proposed', stayed: 0 });
    expect(tree()).toEqual(['-+b: c', '-+dad: ', 'dad+mum: a, b']);
  });

  it('refuses a third parent for someone in the tree and writes nothing', async () => {
    seed(['dad', 'anna', 'kid', 'berta'], [['dad', 'parent_child', 'kid'], ['anna', 'parent_child', 'kid']]);
    await promote('dad');
    link('n1', 'berta', 'parent_child', 'kid');
    await expect(promote('berta')).rejects.toThrow('"kid" already has two parents in the tree, and the links add "berta".');
    expect(people()).toBe(3);
  });

  it('refuses a parent who is a descendant in the tree', async () => {
    seed(['gran', 'mum', 'kid', 'new'], [['gran', 'parent_child', 'mum'], ['mum', 'parent_child', 'kid']]);
    await promote('gran');
    link('n1', 'kid', 'parent_child', 'new');
    link('n2', 'new', 'parent_child', 'gran');
    await expect(promote('new')).rejects.toThrow('form a circle');
    expect(people()).toBe(3);
  });

  it('leaves out dismissed factsheets and people deleted from the tree', async () => {
    seed(['dad', 'mum', 'kid', 'gone'], [['dad', 'parent_child', 'kid'], ['mum', 'parent_child', 'kid'], ['kid', 'spouse', 'gone']]);
    const c = rawClient(db);
    c.prepare(`UPDATE factsheets SET status = 'dismissed' WHERE id = 'mum'`).run();
    await solo('gone');
    c.prepare(`UPDATE persons SET deleted_at = 'x'`).run();
    expect(await promote('kid')).toMatchObject({ personsCreated: 2, familiesCreated: 1 });
    expect(tree()).toEqual(['-+dad: kid']);
    expect(c.prepare(`SELECT status FROM factsheets WHERE id = 'mum'`).get()).toEqual({ status: 'dismissed' });
  });

  it('fills the summaries and ancestor paths of everyone it adds', async () => {
    seed(['gran', 'mum', 'dad', 'kid'], [
      ['mum', 'parent_child', 'kid'], ['dad', 'parent_child', 'kid'], ['mum', 'spouse', 'dad'], ['gran', 'parent_child', 'mum'],
    ]);
    await promote('dad');
    const c = rawClient(db);
    expect(c.prepare(`
      SELECT f.id, s.spouse_count AS spouses, s.child_count AS children, s.parent_count AS parents
      FROM person_summary s JOIN factsheets f ON f.promoted_person_id = s.person_id ORDER BY f.id`).all(),
    ).toEqual([
      { id: 'dad', spouses: 1, children: 1, parents: 0 },
      { id: 'gran', spouses: 0, children: 1, parents: 0 },
      { id: 'kid', spouses: 0, children: 0, parents: 2 },
      { id: 'mum', spouses: 1, children: 1, parents: 1 },
    ]);
    expect((c.prepare(`
      SELECT a.id || '>' || d.id || ':' || p.depth AS path
      FROM ancestor_paths p
      JOIN factsheets a ON a.promoted_person_id = p.ancestor_id
      JOIN factsheets d ON d.promoted_person_id = p.descendant_id
      WHERE p.depth > 0`).all() as Array<{ path: string }>).map((r) => r.path).sort(),
    ).toEqual(['dad>kid:1', 'gran>kid:2', 'gran>mum:1', 'mum>kid:1']);
  });
});
