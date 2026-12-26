/**
 * merge_people through the real /api/mcp route (ADR-021): preview with a hash,
 * commit with decisions, refusals, every reference moved, and undo_batch
 * restoring the exact prior rows.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { setupMcpFamily, insertPerson, seedToken, callTool, rpc, NOW } from './harness';

const SURNAME = 'Zzmergetestov';
type Db = ReturnType<typeof setupMcpFamily>['familyDb'];

/** Tables that hold data a merge can touch (derived tables are compared separately). */
const DATA_TABLES = [
  'persons', 'person_names', 'families', 'children', 'events', 'sources', 'source_citations', 'biographies', 'historical_context',
  'research_items', 'research_item_persons', 'research_facts', 'research_canvas_positions', 'match_candidates', 'relationship_justifications',
  'factsheets', 'research_threads', 'research_thread_events', 'search_attempts', 'pending_contributions', 'tree_group_members', 'tree_groups',
  'media_persons', 'media',
];

async function wipe(db: Db) {
  await db.run(sql`PRAGMA foreign_keys = OFF`);
  for (const t of [...DATA_TABLES, 'change_batch_items', 'change_batches', 'ancestor_paths', 'person_summary', 'mcp_idempotency']) {
    await db.run(sql.raw(`DELETE FROM ${t}`));
  }
  await db.run(sql`PRAGMA foreign_keys = ON`);
}

/**
 * Dad + mom (family fam-parents) with two children that are the same man twice,
 * p-keep and p-dup. p-dup also has a wife and a child, and rows in every table
 * that refers to a person.
 */
async function seedTree(db: Db) {
  await wipe(db);
  await insertPerson(db, { id: 'p-dad', given: 'Piotr', surname: 'Exampleson', birth: '1820', death: '1880' });
  await insertPerson(db, { id: 'p-mom', given: 'Anna', surname: 'Exampleson', sex: 'F', birth: '1825', death: '1890' });
  await insertPerson(db, { id: 'p-keep', given: 'Jan', surname: 'Exampleson', birth: '1850', birthPlace: 'Testville' });
  await insertPerson(db, { id: 'p-dup', given: 'Jan', surname: 'Exampleski', birth: '1851', birthPlace: 'Testville', death: '1910' });
  await insertPerson(db, { id: 'p-wife', given: 'Maria', surname: 'Sampleova', sex: 'F', birth: '1855', death: '1930' });
  await insertPerson(db, { id: 'p-kid', given: 'Karl', surname: 'Exampleson', birth: '1880', death: '1950' });
  await db.run(sql`UPDATE persons SET notes = 'A miller.' WHERE id = 'p-dup'`);
  await db.run(sql`INSERT INTO person_names (id, person_id, name_type, given_name, surname, is_primary, created_at) VALUES ('n-dup-alt', 'p-dup', 'aka', 'Janek', 'Exampleski', 0, ${NOW})`);
  await db.run(sql`INSERT INTO events (id, event_type, date_original, place_text, person_id, created_at, updated_at) VALUES ('e-dup-res', 'residence', '1900', 'Newtown', 'p-dup', ${NOW}, ${NOW})`);

  await db.run(sql`INSERT INTO families (id, partner1_id, partner2_id, relationship_type, created_at, updated_at) VALUES ('fam-parents', 'p-dad', 'p-mom', 'married', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('c-keep', 'fam-parents', 'p-keep', ${NOW}), ('c-dup', 'fam-parents', 'p-dup', ${NOW})`);
  await db.run(sql`INSERT INTO families (id, partner1_id, partner2_id, relationship_type, created_at, updated_at) VALUES ('fam-own', 'p-dup', 'p-wife', 'married', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('c-kid', 'fam-own', 'p-kid', ${NOW})`);

  await db.run(sql`INSERT INTO sources (id, title, created_at, updated_at) VALUES ('s-1', 'Parish register', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO source_citations (id, source_id, person_id, created_at) VALUES ('sc-keep', 's-1', 'p-keep', ${NOW}), ('sc-dup', 's-1', 'p-dup', ${NOW})`);
  await db.run(sql`INSERT INTO source_citations (id, source_id, event_id, created_at) VALUES ('sc-dup-birth', 's-1', 'b-p-dup', ${NOW})`);
  await db.run(sql`INSERT INTO source_citations (id, source_id, person_name_id, created_at) VALUES ('sc-dup-alt', 's-1', 'n-dup-alt', ${NOW})`);
  await db.run(sql`INSERT INTO relationship_justifications (id, child_link_id, justification_text, author_id, created_at, updated_at) VALUES ('rj-dup', 'c-dup', 'Same parents', 'u-alice', ${NOW}, ${NOW})`);

  await db.run(sql`INSERT INTO research_items (id, title, discovery_method, created_by, created_at, updated_at) VALUES ('ri-1', 'Item one', 'manual', 'u-alice', ${NOW}, ${NOW}), ('ri-2', 'Item two', 'manual', 'u-alice', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO research_item_persons (research_item_id, person_id) VALUES ('ri-1', 'p-keep'), ('ri-1', 'p-dup'), ('ri-2', 'p-dup')`);
  await db.run(sql`INSERT INTO tree_groups (id, name, created_by, created_at, updated_at) VALUES ('tg-1', 'Eastside', 'u-alice', ${NOW}, ${NOW}), ('tg-2', 'Millbrook', 'u-alice', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO tree_group_members (group_id, person_id, mode) VALUES ('tg-1', 'p-keep', 'include'), ('tg-1', 'p-dup', 'include'), ('tg-2', 'p-dup', 'exclude')`);
  await db.run(sql`INSERT INTO media (id, file_name, mime_type, file_size, width, height, created_by, created_at, updated_at) VALUES
    ('ph-both', 'a.jpg', 'image/webp', 1, 1, 1, 'u-alice', ${NOW}, ${NOW}), ('ph-dup', 'b.jpg', 'image/webp', 1, 1, 1, 'u-alice', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO media_persons (media_id, person_id, is_portrait) VALUES ('ph-both', 'p-keep', 1), ('ph-both', 'p-dup', 0), ('ph-dup', 'p-dup', 1)`);
  await db.run(sql`INSERT INTO research_facts (id, person_id, fact_type, fact_value, research_item_id, created_at, updated_at) VALUES ('rf-dup', 'p-dup', 'birth_date', '1851', 'ri-2', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO factsheets (id, title, status, promoted_person_id, created_by, created_at, updated_at) VALUES ('fs-dup', 'Jan', 'promoted', 'p-dup', 'u-alice', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO research_threads (id, title, seed_person_id, created_by, created_at, updated_at) VALUES ('th-1', 'Who was Jan', 'p-dup', 'u-alice', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO research_thread_events (id, thread_id, event_type, actor_id, person_id, occurred_at) VALUES ('te-1', 'th-1', 'note', 'u-alice', 'p-dup', ${NOW})`);
  await db.run(sql`INSERT INTO search_attempts (id, person_id, provider_kind, outcome, created_by, searched_at, created_at, updated_at) VALUES ('sa-1', 'p-dup', 'web', 'nothing', 'u-alice', 1, 1, 1)`);
  await db.run(sql`INSERT INTO biographies (id, person_id, tone, length, focus, content, model, created_at) VALUES
    ('bio-keep', 'p-keep', 'formal', 'brief', 'life_overview', 'k', 'm', ${NOW}),
    ('bio-dup-same', 'p-dup', 'formal', 'brief', 'life_overview', 'd', 'm', ${NOW}),
    ('bio-dup-other', 'p-dup', 'formal', 'standard', 'life_overview', 'd2', 'm', ${NOW})`);
  await db.run(sql`INSERT INTO historical_context (id, person_id, events, model, created_at) VALUES ('hc-keep', 'p-keep', '[]', 'm', ${NOW}), ('hc-dup', 'p-dup', '[]', 'm', ${NOW})`);
  await db.run(sql`INSERT INTO research_canvas_positions (id, person_id, node_type, node_id, x, y) VALUES ('cp-keep', 'p-keep', 'source', 's-1', 1, 1), ('cp-dup-same', 'p-dup', 'source', 's-1', 2, 2), ('cp-dup-other', 'p-dup', 'note', 'n-1', 3, 3)`);
  await db.run(sql`INSERT INTO match_candidates (id, person_id, source_system, external_id, external_data, match_score, created_at) VALUES ('mc-keep', 'p-keep', 'wikitree', 'W-1', '{}', 0.9, ${NOW}), ('mc-dup-same', 'p-dup', 'wikitree', 'W-1', '{}', 0.9, ${NOW}), ('mc-dup-other', 'p-dup', 'wikitree', 'W-2', '{}', 0.5, ${NOW})`);
  await db.run(sql`INSERT INTO pending_contributions (id, user_id, operation, entity_type, entity_id, payload, created_at, updated_at) VALUES ('pc-1', 'u-alice', 'update', 'person', 'p-dup', '{}', ${NOW}, ${NOW}), ('pc-2', 'u-alice', 'update', 'family', 'p-dup', '{}', ${NOW}, ${NOW})`);

  const { rebuildClosureTable, rebuildAllSummaries } = await import('@ancstra/db');
  await rebuildClosureTable(db);
  await rebuildAllSummaries(db);
}

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-merge-',
  seed: async (db) => seedTree(db),
  beforeEachTest: async ({ familyDb }) => seedTree(familyDb),
});

const tokens = new Map<string, string>();
beforeEach(() => tokens.clear());
const tokenFor = async (...scopes: string[]) => {
  const key = scopes.join(',');
  if (!tokens.has(key)) tokens.set(key, await seedToken(mcp, scopes));
  return tokens.get(key)!;
};
const editToken = () => tokenFor('research', 'tree:edit');
const merge = async (args: Record<string, unknown>, token?: string) =>
  callTool(token ?? (await editToken()), 'merge_people', { family: 'f1', keep_id: 'p-keep', merge_id: 'p-dup', ...args });
const preview = (args: Record<string, unknown> = {}) => merge({ mode: 'preview', ...args });
const DECISIONS = [{ field: 'surname', keep: 'keep' }, { field: 'birth_date', keep: 'merge' }];
const commit = async (extra: Record<string, unknown> = {}) => {
  const p = await preview();
  return merge({ mode: 'commit', hash: p.data.hash, decisions: DECISIONS, ...extra });
};

async function dump(db: Db) {
  const out: Record<string, unknown[]> = {};
  for (const t of DATA_TABLES) out[t] = await db.all(sql.raw(`SELECT * FROM ${t} ORDER BY ${t === 'research_item_persons' ? 'research_item_id, person_id' : t === 'tree_group_members' ? 'group_id, person_id' : t === 'media_persons' ? 'media_id, person_id' : 'id'}`));
  return out;
}
const ids = async (db: Db, query: string) => (await db.all<{ id: string }>(sql.raw(query))).map((r) => r.id).sort();

describe('tools/list', () => {
  it('describes merge_people with a title and annotations', async () => {
    const { body } = await rpc(await editToken(), 'tools/list');
    const tool = (body.result.tools as Array<{ name: string; title?: string; description: string; annotations: Record<string, boolean> }>).find((t) => t.name === 'merge_people')!;
    expect(tool.title).toBeTruthy();
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(tool.description).toContain('tree:edit');
  });
});

describe('merge_people preview', () => {
  it('lists differing fields, fills, moved counts and a hash, and writes nothing', async () => {
    const before = await dump(mcp.familyDb);
    const res = await preview();
    expect(res.isError).toBe(false);
    expect(res.data.keep).toMatchObject({ id: 'p-keep', version: 1 });
    expect(res.data.differing.map((d: { field: string }) => d.field)).toEqual(['surname', 'birth_date']);
    expect(res.data.differing[0]).toEqual({ field: 'surname', keep: 'Exampleson', merge: 'Exampleski' });
    expect(res.data.fills).toEqual(expect.arrayContaining(['notes', 'death_date']));
    expect(res.data.blockers).toEqual([]);
    const moved = Object.fromEntries(res.data.moves.map((m: { table: string; column: string; repointed: number; deduped: number }) => [`${m.table}.${m.column}`, [m.repointed, m.deduped]]));
    expect(moved).toMatchObject({
      'children.person_id': [0, 1],
      'families.partner1_id': [1, 0],
      'events.person_id': [2, 1], // death + residence move, birth is the same event
      'person_names.person_id': [2, 0],
      'source_citations.person_id': [1, 0],
      'research_item_persons.person_id': [1, 1],
      'tree_group_members.person_id': [1, 1],
      'media_persons.person_id': [1, 1],
      'biographies.person_id': [1, 1],
      'historical_context.person_id': [0, 1],
      'research_canvas_positions.person_id': [1, 1],
      'match_candidates.person_id': [1, 1],
      'factsheets.promoted_person_id': [1, 0],
      'search_attempts.person_id': [1, 0],
      'pending_contributions.entity_id': [1, 0],
    });
    expect(res.data.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await dump(mcp.familyDb)).toEqual(before);
    expect(await ids(mcp.familyDb, 'SELECT id FROM change_batches')).toEqual([]);
  });
});

describe('merge_people commit checks', () => {
  it('refuses a commit without a hash, with a stale hash, and without decisions', async () => {
    const p = await preview();
    const noHash = await merge({ mode: 'commit', decisions: DECISIONS });
    expect(noHash.isError).toBe(true);
    expect(noHash.text).toContain('preview');

    const noDecisions = await merge({ mode: 'commit', hash: p.data.hash });
    expect(noDecisions.isError).toBe(true);
    expect(noDecisions.text).toContain('surname');
    expect(noDecisions.text).toContain('birth_date');
    const partial = await merge({ mode: 'commit', hash: p.data.hash, decisions: [DECISIONS[0]] });
    expect(partial.isError).toBe(true);
    expect(partial.text).toContain('birth_date');
    expect(partial.text).not.toMatch(/missing.*surname/i);
    const unknown = await merge({ mode: 'commit', hash: p.data.hash, decisions: [...DECISIONS, { field: 'notes', keep: 'merge' }] });
    expect(unknown.isError).toBe(true);

    // the person changes after the preview
    await mcp.familyDb.run(sql`UPDATE persons SET version = version + 1 WHERE id = 'p-dup'`);
    const stale = await merge({ mode: 'commit', hash: p.data.hash, decisions: DECISIONS });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('hash');
    expect(await ids(mcp.familyDb, 'SELECT id FROM persons WHERE deleted_at IS NOT NULL')).toEqual([]);
    expect(await ids(mcp.familyDb, 'SELECT id FROM change_batches')).toEqual([]);
  });

  it('refuses the same person, an ancestor and a descendant, spouses, and a deleted person', async () => {
    const same = await merge({ mode: 'preview', merge_id: 'p-keep' });
    expect(same.isError).toBe(true);
    const parent = await merge({ mode: 'preview', keep_id: 'p-dad', merge_id: 'p-keep' });
    expect(parent.data.blockers.join(' ')).toContain('ancestor');
    const child = await merge({ mode: 'preview', keep_id: 'p-keep', merge_id: 'p-dad' });
    expect(child.data.blockers.join(' ')).toContain('ancestor');
    const grand = await merge({ mode: 'preview', keep_id: 'p-dad', merge_id: 'p-kid' });
    expect(grand.data.blockers.join(' ')).toContain('ancestor');
    const spouses = await merge({ mode: 'preview', keep_id: 'p-dad', merge_id: 'p-mom' });
    expect(spouses.data.blockers.join(' ')).toContain('partners');
    // a commit with a hash from a blocked preview is refused too
    const blocked = await merge({ mode: 'commit', keep_id: 'p-dad', merge_id: 'p-mom', hash: spouses.data.hash, decisions: [] });
    expect(blocked.isError).toBe(true);
    await mcp.familyDb.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'p-wife'`);
    const gone = await merge({ mode: 'preview', merge_id: 'p-wife' });
    expect(gone.data?.blockers.join(' ') ?? gone.text).toContain('deleted');
    const unknown = await merge({ mode: 'preview', merge_id: 'p-nope' });
    expect(unknown.isError).toBe(true);
  });
});

describe('merging someone unconfirmed', () => {
  const kept = async () => (await mcp.familyDb.all<{ unconfirmed: number }>(sql`SELECT unconfirmed FROM persons WHERE id = 'p-keep'`))[0].unconfirmed;

  it('confirms them when they turn out to be someone confirmed', async () => {
    await mcp.familyDb.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id = 'p-keep'`);
    expect((await commit()).isError).toBe(false);
    expect(await kept()).toBe(0);
  });

  it('keeps the mark when neither was confirmed', async () => {
    await mcp.familyDb.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id IN ('p-keep', 'p-dup')`);
    expect((await commit()).isError).toBe(false);
    expect(await kept()).toBe(1);
  });

  it('says in the preview that they will be confirmed', async () => {
    const says = async () => ((await merge({ mode: 'preview' })).data.warnings as string[]).filter((w) => w.includes('will be confirmed'));
    expect(await says()).toEqual([]);
    await mcp.familyDb.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id = 'p-dup'`);
    expect(await says()).toEqual([expect.stringContaining('p-dup is unconfirmed')]);
  });

  it.each(['p-keep', 'p-dup'])('takes %s out of the group for unconfirmed people, and undo puts them back', async (id) => {
    await mcp.familyDb.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id = ${id}`);
    await mcp.familyDb.run(sql`
      INSERT INTO tree_groups (id, name, color, kind, visible, sort_order, created_by, created_at, updated_at)
      VALUES ('tg-u', 'Не подтверждено', 'amber', 'manual', 1, 9, 'u-alice', ${NOW}, ${NOW})`);
    await mcp.familyDb.run(sql`INSERT INTO tree_group_members (group_id, person_id, mode) VALUES ('tg-u', ${id}, 'include')`);
    const members = () => mcp.familyDb.all(sql`SELECT person_id, mode FROM tree_group_members WHERE group_id = 'tg-u'`);

    const res = await commit();
    expect(res.isError).toBe(false);
    expect(await members()).toEqual([]);
    const undone = await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId });
    expect(undone.isError, undone.text).toBe(false);
    expect(await members()).toEqual([{ person_id: id, mode: 'include' }]);
  });
});

describe('merge_people commit and undo_batch', () => {
  it('moves every reference to the kept person, soft-deletes the other, and undo restores the exact rows', async () => {
    const before = await dump(mcp.familyDb);
    const counts = async (q: string) => Number((await mcp.familyDb.all<{ n: number }>(sql.raw(q)))[0].n);
    const citationsBefore = await counts('SELECT COUNT(*) AS n FROM source_citations');

    const res = await commit();
    expect(res.isError).toBe(false);
    expect(res.data).toMatchObject({ batchId: expect.any(String), keepId: 'p-keep', mergedId: 'p-dup' });
    const db = mcp.familyDb;

    // Every reference points at p-keep; nothing at p-dup but the soft-deleted row itself.
    const refs = [
      'person_names.person_id', 'children.person_id', 'events.person_id', 'source_citations.person_id', 'biographies.person_id',
      'historical_context.person_id', 'research_item_persons.person_id', 'tree_group_members.person_id', 'media_persons.person_id', 'research_facts.person_id', 'research_canvas_positions.person_id',
      'match_candidates.person_id', 'factsheets.promoted_person_id', 'research_threads.seed_person_id', 'research_thread_events.person_id',
      'search_attempts.person_id', 'families.partner1_id', 'families.partner2_id',
    ];
    for (const ref of refs) {
      const [t, c] = ref.split('.');
      expect(await counts(`SELECT COUNT(*) AS n FROM ${t} WHERE ${c} = 'p-dup'`), ref).toBe(0);
    }
    expect(await counts(`SELECT COUNT(*) AS n FROM pending_contributions WHERE entity_id = 'p-dup'`)).toBe(1); // the family one, not a person
    expect(await db.all(sql`SELECT entity_id FROM pending_contributions WHERE id = 'pc-1'`)).toEqual([{ entity_id: 'p-keep' }]);

    // No duplicate child rows; the justification and citations survived (retargeted, not cascaded away).
    expect(await db.all(sql`SELECT id FROM children WHERE family_id = 'fam-parents' AND person_id = 'p-keep'`)).toHaveLength(1);
    expect(await db.all(sql`SELECT child_link_id FROM relationship_justifications WHERE id = 'rj-dup'`)).toEqual([{ child_link_id: 'c-keep' }]);
    expect(await counts('SELECT COUNT(*) AS n FROM source_citations')).toBe(citationsBefore);
    expect(await db.all(sql`SELECT event_id FROM source_citations WHERE id = 'sc-dup-birth'`)).toEqual([{ event_id: 'b-p-keep' }]);
    expect(await db.all(sql`SELECT person_name_id FROM source_citations WHERE id = 'sc-dup-alt'`)).toEqual([{ person_name_id: 'n-dup-alt' }]);
    expect(await db.all(sql`SELECT partner1_id FROM families WHERE id = 'fam-own'`)).toEqual([{ partner1_id: 'p-keep' }]);
    // both photos are on the kept person, whose own portrait stays the portrait
    expect(await db.all(sql`SELECT media_id, is_portrait FROM media_persons WHERE person_id = 'p-keep' ORDER BY media_id`))
      .toEqual([{ media_id: 'ph-both', is_portrait: 1 }, { media_id: 'ph-dup', is_portrait: 0 }]);
    // one birth, one death on the kept person; decisions applied
    const events = await db.all<{ event_type: string; date_original: string; place_text: string | null }>(
      sql`SELECT event_type, date_original, place_text FROM events WHERE person_id = 'p-keep' ORDER BY event_type, date_original`);
    expect(events).toEqual([
      { event_type: 'birth', date_original: '1851', place_text: 'Testville' },
      { event_type: 'death', date_original: '1910', place_text: null },
      { event_type: 'residence', date_original: '1900', place_text: 'Newtown' },
    ]);
    const names = await db.all<{ id: string; surname: string; is_primary: number }>(sql`SELECT id, surname, is_primary FROM person_names WHERE person_id = 'p-keep' ORDER BY id`);
    expect(names.filter((n) => n.is_primary === 1)).toEqual([{ id: 'n-p-keep', surname: 'Exampleson', is_primary: 1 }]);
    expect(names.map((n) => n.id)).toEqual(['n-dup-alt', 'n-p-dup', 'n-p-keep']);
    const keep = (await db.all<Record<string, unknown>>(sql`SELECT * FROM persons WHERE id = 'p-keep'`))[0];
    expect(keep).toMatchObject({ notes: 'A miller.', version: 2, deleted_at: null });
    const gone = (await db.all<Record<string, unknown>>(sql`SELECT * FROM persons WHERE id = 'p-dup'`))[0];
    expect(gone.deleted_at).toEqual(expect.any(String));
    // derived tables
    expect(await db.all(sql`SELECT person_id FROM person_summary WHERE person_id = 'p-dup'`)).toEqual([]);
    expect(await db.all(sql`SELECT ancestor_id FROM ancestor_paths WHERE ancestor_id = 'p-dup' OR descendant_id = 'p-dup'`)).toEqual([]);
    expect(await db.all(sql`SELECT ancestor_id FROM ancestor_paths WHERE ancestor_id = 'p-keep' AND descendant_id = 'p-kid' AND depth = 1`)).toHaveLength(1);
    const summary = (await db.all<Record<string, unknown>>(sql`SELECT spouse_count, child_count, death_date FROM person_summary WHERE person_id = 'p-keep'`))[0];
    expect(summary).toMatchObject({ spouse_count: 1, child_count: 1, death_date: '1910' });
    // the batch and the activity entry
    const batch = (await db.all<Record<string, unknown>>(sql`SELECT * FROM change_batches WHERE id = ${res.data.batchId}`))[0];
    expect(batch).toMatchObject({ kind: 'merge', token_id: 'tok-research-tree:edit' });
    const feed = (await mcp.central.select().from(centralSchema.activityFeed).all()).filter((a) => a.action === 'persons_merged');
    expect(feed).toHaveLength(1);
    expect(JSON.parse(feed[0].metadata!)).toMatchObject({ via: 'mcp', tokenId: 'tok-research-tree:edit', batchId: res.data.batchId, mergedPersonId: 'p-dup' });

    expect(await db.all(sql`PRAGMA foreign_key_check`)).toEqual([]);

    // Undo: the full rows of every table are back as they were.
    const undone = await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId });
    expect(undone.isError).toBe(false);
    expect(await dump(mcp.familyDb)).toEqual(before);
    expect(await db.all(sql`PRAGMA foreign_key_check`)).toEqual([]);
    expect(await db.all(sql`SELECT person_id FROM person_summary WHERE person_id = 'p-dup'`)).toHaveLength(1);
    expect(await db.all(sql`SELECT ancestor_id FROM ancestor_paths WHERE ancestor_id = 'p-dup' AND descendant_id = 'p-kid'`)).toHaveLength(1);
    // once only
    expect((await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId })).isError).toBe(true);
  });

  it('applies the other decision: the merged person\'s surname and birth date', async () => {
    const p = await preview();
    const res = await merge({ mode: 'commit', hash: p.data.hash, decisions: [{ field: 'surname', keep: 'merge' }, { field: 'birth_date', keep: 'keep' }] });
    expect(res.isError).toBe(false);
    const primary = await mcp.familyDb.all(sql`SELECT id, surname FROM person_names WHERE person_id = 'p-keep' AND is_primary = 1`);
    expect(primary).toEqual([{ id: 'n-p-dup', surname: 'Exampleski' }]);
    // the old primary stays as an alternate
    expect(await mcp.familyDb.all(sql`SELECT is_primary FROM person_names WHERE id = 'n-p-keep'`)).toEqual([{ is_primary: 0 }]);
    expect(await mcp.familyDb.all(sql`SELECT date_original FROM events WHERE id = 'b-p-keep'`)).toEqual([{ date_original: '1850' }]);
  });

  it('undo refuses, changing nothing, after the kept person was edited', async () => {
    const res = await commit();
    await mcp.familyDb.run(sql`UPDATE persons SET version = version + 1 WHERE id = 'p-keep'`);
    const refused = await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('Not undone');
    expect(await ids(mcp.familyDb, `SELECT id FROM persons WHERE deleted_at IS NOT NULL`)).toEqual(['p-dup']);
  });

  it('replays a commit with the same idempotency_key and writes nothing twice', async () => {
    const p = await preview();
    const args = { mode: 'commit', hash: p.data.hash, decisions: DECISIONS, idempotency_key: 'merge-1' };
    const first = await merge(args);
    const second = await merge(args);
    expect(second.data).toEqual(first.data);
    expect(await ids(mcp.familyDb, 'SELECT id FROM change_batches')).toHaveLength(1);
  });
});

describe('merge_people and living people', () => {
  it('hides values in a preview, and needs user_named_person to commit', async () => {
    // Somebody said so about each of them; a status worked out from dates never differs.
    await mcp.familyDb.run(sql`UPDATE persons SET living_source = 'stated', is_living = (id = 'p-dup') WHERE id IN ('p-keep', 'p-dup')`);
    await mcp.familyDb.run(sql`UPDATE person_names SET surname = ${SURNAME} WHERE id = 'n-p-dup'`);
    const p = await preview();
    expect(p.isError).toBe(false);
    expect(p.text).not.toContain(SURNAME);
    expect(p.text).not.toContain('1851');
    expect(p.data.differing.map((d: { field: string }) => d.field)).toEqual(expect.arrayContaining(['surname', 'birth_date', 'is_living']));
    expect(p.data.differing.every((d: Record<string, unknown>) => Object.keys(d).join() === 'field')).toBe(true);
    expect(p.data.merge).toEqual({ id: 'p-dup', version: 1, living: true });

    const decisions = [...DECISIONS, { field: 'is_living', keep: 'keep' }];
    const refused = await merge({ mode: 'commit', hash: p.data.hash, decisions });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('user_named_person');
    expect(refused.text).not.toContain(SURNAME);
    expect(await ids(mcp.familyDb, 'SELECT id FROM persons WHERE deleted_at IS NOT NULL')).toEqual([]);

    const shown = await merge({ mode: 'preview', user_named_person: true });
    expect(shown.data.differing.find((d: { field: string }) => d.field === 'surname')).toEqual({ field: 'surname', keep: 'Exampleson', merge: SURNAME });
    const ok = await merge({ mode: 'commit', hash: shown.data.hash, decisions, user_named_person: true });
    expect(ok.isError).toBe(false);
    expect(ok.text).not.toContain(SURNAME);
  });
});

describe('scope and role', () => {
  it('refuses a token without tree:edit, a viewer and an editor', async () => {
    const research = await preview() && await merge({ mode: 'preview' }, await tokenFor('research'));
    expect(research.isError).toBe(true);
    expect(research.text).toContain("'tree:edit' scope");
    for (const role of ['viewer', 'editor'] as const) {
      await mcp.central.update(centralSchema.familyMembers).set({ role }).run();
      const res = await preview();
      expect(res.isError, role).toBe(true);
      expect(res.text, role).toContain('Not allowed');
    }
    await mcp.central.update(centralSchema.familyMembers).set({ role: 'admin' }).run();
    expect((await preview()).isError).toBe(false);
  });
});

describe('merge_people and the living status', () => {
  const status = async () =>
    (await mcp.familyDb.all<{ is_living: number; living_source: string | null }>(sql`SELECT is_living, living_source FROM persons WHERE id = 'p-keep'`))[0];
  const set = (id: string, living: number, source: string) =>
    mcp.familyDb.run(sql`UPDATE persons SET is_living = ${living}, living_source = ${source} WHERE id = ${id}`);
  const commit = async () => {
    const p = await preview({ user_named_person: true });
    return merge({ mode: 'commit', hash: p.data.hash, user_named_person: true, decisions: DECISIONS });
  };

  it('is worked out again when nobody said anything', async () => {
    await set('p-keep', 1, 'none');
    await set('p-dup', 0, 'dates');
    expect((await commit()).isError).toBe(false);
    expect(await status()).toEqual({ is_living: 0, living_source: 'dates' });
  });

  it('keeps what was said about only one of them, and undo brings both back', async () => {
    await set('p-keep', 0, 'dates');
    await set('p-dup', 0, 'stated');
    const done = await commit();
    expect(done.isError).toBe(false);
    expect(await status()).toEqual({ is_living: 0, living_source: 'stated' });
    await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: done.data.batchId });
    expect((await status()).living_source).toBe('dates');
  });
});
