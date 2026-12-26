/**
 * create_family, import_gedcom and undo_batch through the real /api/mcp route
 * (ADR-021): the whole path, then the refusals.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { createFamilyDb, ensureFamilySchema } from '@ancstra/db';
import { setupMcpFamily, insertPerson, seedToken, callTool, rpc, NOW } from './harness';
import { buildGedcom } from './gedcom-fixtures';
import { MCP_GEDCOM_MAX_BYTES, MCP_GEDCOM_MAX_PEOPLE } from '@/lib/gedcom/limits';

const mcp = setupMcpFamily({ familyName: 'Testovas', tmpPrefix: 'ancstra-mcp-tree-edit-' });

let dataDir = '';
let previousDataDir: string | undefined;
beforeAll(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-mcp-data-'));
  previousDataDir = process.env.ANCSTRA_DATA_DIR;
  process.env.ANCSTRA_DATA_DIR = dataDir;
  delete process.env.CENTRAL_DATABASE_URL;
});
afterAll(() => {
  if (previousDataDir === undefined) delete process.env.ANCSTRA_DATA_DIR;
  else process.env.ANCSTRA_DATA_DIR = previousDataDir;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const GED = buildGedcom({ people: 16, sources: 2, living: 2, firstSurname: 'Zzimportov' });

const editToken = () => seedToken(mcp, ['research', 'tree:edit']);

/** Open the family database of a family created through the tool. */
async function familyDbOf(familyId: string) {
  const row = await mcp.central.select().from(centralSchema.familyRegistry).all();
  const reg = row.find((r) => r.id === familyId)!;
  const db = createFamilyDb(reg.dbFilename);
  await ensureFamilySchema(db, reg.dbFilename);
  return db;
}

const count = async (db: ReturnType<typeof createFamilyDb>, table: string, where = '1=1') =>
  Number((await db.all<{ n: number }>(sql.raw(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)))[0].n);

async function newFamily(token: string, name = 'Importovs') {
  const res = await callTool(token, 'create_family', { name });
  expect(res.isError).toBe(false);
  return res.data.familyId as string;
}

describe('tools/list', () => {
  it('describes the tree-editing tools with a title and honest annotations', async () => {
    const { body } = await rpc(await editToken(), 'tools/list');
    const tools = body.result.tools as Array<{ name: string; title?: string; description: string; annotations: Record<string, boolean> }>;
    const by = (n: string) => tools.find((t) => t.name === n)!;
    for (const name of ['create_family', 'import_gedcom', 'undo_batch']) {
      expect(by(name).title, name).toBeTruthy();
      expect(by(name).annotations.readOnlyHint, name).toBe(false);
    }
    expect(by('undo_batch').annotations.destructiveHint).toBe(true);
    expect(by('create_family').annotations.destructiveHint).toBe(false);
    expect(by('import_gedcom').description).toContain(`${MCP_GEDCOM_MAX_PEOPLE} people`);
    expect(by('import_gedcom').description).toContain('tree:edit');
  });
});

describe('create_family', () => {
  it('creates a family the user owns and logs it', async () => {
    const token = await editToken();
    const res = await callTool(token, 'create_family', { name: '  Newfolks  ' });
    expect(res.isError).toBe(false);
    expect(res.data).toEqual({ familyId: expect.any(String), name: 'Newfolks' });

    const list = await callTool(token, 'list_families', {});
    expect(list.data.families).toContainEqual({ id: res.data.familyId, name: 'Newfolks', role: 'owner' });

    const feed = await mcp.central.select().from(centralSchema.activityFeed).all();
    const entry = feed.find((a) => a.action === 'family_created')!;
    expect(entry).toMatchObject({ familyId: res.data.familyId, userId: 'u-alice', entityType: 'family' });
    expect(JSON.parse(entry.metadata!)).toMatchObject({ via: 'mcp', tokenId: 'tok-research-tree:edit' });
  });

  it('refuses a name the user already has, case-insensitively, and gives the id', async () => {
    const token = await editToken();
    const res = await callTool(token, 'create_family', { name: ' testovas ' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('already have a family');
    expect(res.text).toContain('f1');
  });
});

describe('import_gedcom → read → undo_batch, end to end', () => {
  it('leaves the tree empty again, with closure and summaries consistent', async () => {
    const token = await editToken();
    const familyId = await newFamily(token);
    const db = await familyDbOf(familyId);

    // preview writes nothing
    const preview = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'preview' });
    expect(preview.isError).toBe(false);
    expect(preview.data.counts).toEqual({ people: 16, families: 4, events: expect.any(Number) });
    expect(preview.data.warnings.some((w: string) => w.startsWith('2 source records are not imported'))).toBe(true);
    expect(preview.data.requiresAllowNonEmpty).toBe(false);
    expect(preview.data.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await count(db, 'persons')).toBe(0);
    expect(await count(db, 'change_batches')).toBe(0);

    // commit
    const commit = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'commit', hash: preview.data.hash });
    expect(commit.isError).toBe(false);
    expect(commit.data).toEqual({ batchId: expect.any(String), counts: { people: 16, families: 4, events: preview.data.counts.events } });
    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(16);
    expect(await count(db, 'families', 'deleted_at IS NULL')).toBe(4);
    expect(await count(db, 'children')).toBe(8);
    expect(await count(db, 'person_summary')).toBe(16);
    expect(await count(db, 'ancestor_paths', 'depth > 0')).toBeGreaterThan(0);
    expect(await count(db, 'persons', "validation_status = 'x'".replace('validation_status', 'privacy_level'))).toBe(0);
    expect(await count(db, 'families', "validation_status = 'confirmed'")).toBe(4);
    expect(await count(db, 'change_batch_items', `batch_id = '${commit.data.batchId}'`)).toBeGreaterThan(16 + 4 + 8);

    // read through the tools: a dead person by name, a living one only as an id
    const found = await callTool(token, 'search_people', { family: familyId, surname: 'Zzimportov' });
    expect(found.isError).toBe(false);
    expect(found.data.people.length).toBeGreaterThan(0);
    const dead = found.data.people.find((p: { living?: boolean }) => !p.living);
    const detail = await callTool(token, 'get_person', { family: familyId, person_id: dead.id });
    expect(detail.data.name).toContain('Zzimportov');

    const livingRow = (await db.all<{ id: string }>(sql`SELECT id FROM persons WHERE is_living = 1 LIMIT 1`))[0];
    const livingDetail = await callTool(token, 'get_person', { family: familyId, person_id: livingRow.id });
    expect(livingDetail.data.name).toBe('Living person');
    expect(livingDetail.text).not.toMatch(/Aldric|Alvina|Bovan|Berta|Cestmir|Corva|Dorvin|Delia/);

    // activity
    const feed = await mcp.central.select().from(centralSchema.activityFeed).all();
    const imported = feed.find((a) => a.action === 'gedcom_imported')!;
    expect(JSON.parse(imported.metadata!)).toMatchObject({ via: 'mcp', persons: 16, families: 4, batchId: commit.data.batchId });

    // undo
    const undone = await callTool(token, 'undo_batch', { family: familyId, batch_id: commit.data.batchId });
    expect(undone.isError).toBe(false);
    expect(undone.data).toMatchObject({ undone: true, batchId: commit.data.batchId, removed: { persons: 16, families: 4, childLinks: 8 } });

    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(0);
    expect(await count(db, 'families', 'deleted_at IS NULL')).toBe(0);
    expect(await count(db, 'children')).toBe(0);
    expect(await count(db, 'person_summary')).toBe(0);
    expect(await count(db, 'ancestor_paths')).toBe(0);
    expect((await callTool(token, 'search_people', { family: familyId, surname: 'Zzimportov' })).data.people).toEqual([]);

    // the earlier state is kept, the batch is marked, the undo is logged
    const batch = (await db.all<{ undone_at: string | null }>(sql`SELECT undone_at FROM change_batches WHERE id = ${commit.data.batchId}`))[0];
    expect(batch.undone_at).not.toBeNull();
    const undoBatch = (await db.all<{ id: string; kind: string }>(sql`SELECT id, kind FROM change_batches WHERE undoes_batch_id = ${commit.data.batchId}`))[0];
    expect(undoBatch.kind).toBe('undo');
    const kept = await db.all<{ table_name: string; before_json: string }>(sql`SELECT table_name, before_json FROM change_batch_items WHERE batch_id = ${undoBatch.id}`);
    expect(kept.filter((k) => k.table_name === 'persons')).toHaveLength(16);
    expect(kept.filter((k) => k.table_name === 'children')).toHaveLength(8);
    expect(JSON.parse(kept.find((k) => k.table_name === 'persons')!.before_json)).toMatchObject({ deleted_at: null, version: 1 });
    const feed2 = await mcp.central.select().from(centralSchema.activityFeed).all();
    expect(feed2.some((a) => a.action === 'batch_undone')).toBe(true);

    // a second undo is refused
    const again = await callTool(token, 'undo_batch', { family: familyId, batch_id: commit.data.batchId });
    expect(again.isError).toBe(true);
    expect(again.text).toContain('already undone');
  });
});

describe('a larger file', () => {
  it('imports 1000 people and takes them all back, derived tables included', async () => {
    const token = await editToken();
    const familyId = await newFamily(token, 'Large');
    const db = await familyDbOf(familyId);
    const text = buildGedcom({ people: 1000, living: 10 });
    const { data: { hash, counts } } = await callTool(token, 'import_gedcom', { family: familyId, text, mode: 'preview' });
    expect(counts.people).toBe(1000);
    const commit = await callTool(token, 'import_gedcom', { family: familyId, text, mode: 'commit', hash });
    expect(commit.isError).toBe(false);
    expect(await count(db, 'person_summary')).toBe(1000);
    // two parents each: 1 self + 2 parent paths per child, 1 self per parent
    expect(await count(db, 'ancestor_paths')).toBe(1000 + 500 * 2);
    const undone = await callTool(token, 'undo_batch', { family: familyId, batch_id: commit.data.batchId });
    expect(undone.isError).toBe(false);
    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(0);
    expect(await count(db, 'person_summary')).toBe(0);
    expect(await count(db, 'ancestor_paths')).toBe(0);
  }, 60_000);
});

describe('import_gedcom refusals', () => {
  it('rejects commit without a hash, with a wrong hash, with changed text and for another family', async () => {
    const token = await editToken();
    const a = await newFamily(token, 'Alpha');
    const b = await newFamily(token, 'Beta');
    const dbA = await familyDbOf(a);
    const dbB = await familyDbOf(b);
    const preview = await callTool(token, 'import_gedcom', { family: a, text: GED, mode: 'preview' });
    const { hash } = preview.data;

    const none = await callTool(token, 'import_gedcom', { family: a, text: GED, mode: 'commit' });
    expect(none.isError).toBe(true);
    expect(none.text).toContain('preview');
    const wrong = await callTool(token, 'import_gedcom', { family: a, text: GED, mode: 'commit', hash: 'f'.repeat(64) });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain('hash does not match');
    const changed = await callTool(token, 'import_gedcom', { family: a, text: GED.replace('Aldric', 'Aldrik'), mode: 'commit', hash });
    expect(changed.isError).toBe(true);
    const other = await callTool(token, 'import_gedcom', { family: b, text: GED, mode: 'commit', hash });
    expect(other.isError).toBe(true);
    expect(await count(dbA, 'persons')).toBe(0);
    expect(await count(dbB, 'persons')).toBe(0);

    // CRLF line endings are the same file
    const crlf = await callTool(token, 'import_gedcom', { family: a, text: GED.replace(/\n/g, '\r\n'), mode: 'commit', hash });
    expect(crlf.isError).toBe(false);
  });

  it('refuses a non-empty tree unless allow_non_empty, and lists duplicates masked', async () => {
    const token = await editToken();
    const familyId = await newFamily(token, 'Gamma');
    const db = await familyDbOf(familyId);
    await insertPerson(db, { id: 'old-dead', given: 'Aldric', surname: 'Zzimportov', birth: '1 JAN 1800', death: '1865' });
    await insertPerson(db, { id: 'old-living', given: 'Alvina', surname: 'Zzimportov', living: true, sex: 'F', birth: '2 JAN 1802' });
    await db.run(sql`UPDATE persons SET updated_at = ${NOW} WHERE 1=1`);
    const { refreshSummary } = await import('@ancstra/db');
    await refreshSummary(db, 'old-dead');
    await refreshSummary(db, 'old-living');

    const preview = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'preview' });
    expect(preview.data.existingPeopleInTree).toBe(2);
    expect(preview.data).toMatchObject({ requiresAllowNonEmpty: true, willBeUnconfirmed: true });
    const dups = preview.data.probableDuplicates.listed as Array<Record<string, unknown>>;
    expect(dups.length).toBeGreaterThan(0);
    const living = dups.find((d) => d.personId === 'old-living');
    if (living) {
      expect(living.living).toBe(true);
      expect(living.givenName).toBeUndefined();
      expect(living.surname).toBeUndefined();
    }
    expect(dups.find((d) => d.personId === 'old-dead')).toMatchObject({ givenName: 'Aldric', surname: 'Zzimportov' });

    const refused = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'commit', hash: preview.data.hash });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('allow_non_empty');
    expect(await count(db, 'persons')).toBe(2);
    const ok = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'commit', hash: preview.data.hash, allow_non_empty: true });
    expect(ok.isError).toBe(false);
    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(18);
    // A file brings no link to the people who were there, and the mark doesn't stand in the way of undo.
    expect(ok.data.unconfirmed).toBe(16);
    expect(await db.all(sql`SELECT id FROM persons WHERE unconfirmed = 0 ORDER BY id`)).toEqual([{ id: 'old-dead' }, { id: 'old-living' }]);
    expect((await callTool(token, 'undo_batch', { family: familyId, batch_id: ok.data.batchId })).isError).toBe(false);
    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(2);
  });

  it('replays a commit that carries the same idempotency_key', async () => {
    const token = await editToken();
    const familyId = await newFamily(token, 'Delta');
    const db = await familyDbOf(familyId);
    const { data: { hash } } = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'preview' });
    const first = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'commit', hash, idempotency_key: 'k-1' });
    const second = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'commit', hash, idempotency_key: 'k-1' });
    expect(second.data).toEqual(first.data);
    expect(await count(db, 'persons')).toBe(16);
    expect(await count(db, 'change_batches')).toBe(1);
  });

  it('enforces the size and people limits', async () => {
    const token = await editToken();
    const familyId = await newFamily(token, 'Epsilon');
    const tooBig = await callTool(token, 'import_gedcom', { family: familyId, text: `0 HEAD\n${'1 NOTE ' + 'x'.repeat(100)}\n`.repeat(Math.ceil(MCP_GEDCOM_MAX_BYTES / 100)), mode: 'preview' });
    expect(tooBig.isError).toBe(true);
    expect(tooBig.text).toContain('at most');
    const tooMany = await callTool(token, 'import_gedcom', { family: familyId, text: buildGedcom({ people: MCP_GEDCOM_MAX_PEOPLE + 8 }), mode: 'preview' });
    expect(tooMany.isError).toBe(true);
    expect(tooMany.text).toContain(`at most ${MCP_GEDCOM_MAX_PEOPLE}`);
    const empty = await callTool(token, 'import_gedcom', { family: familyId, text: '0 HEAD\n0 TRLR\n', mode: 'preview' });
    expect(empty.isError).toBe(true);
  });
});

describe('undo_batch refusals', () => {
  async function imported(name: string) {
    const token = await editToken();
    const familyId = await newFamily(token, name);
    const db = await familyDbOf(familyId);
    const { data: { hash } } = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'preview' });
    const commit = await callTool(token, 'import_gedcom', { family: familyId, text: GED, mode: 'commit', hash });
    return { token, familyId, db, batchId: commit.data.batchId as string };
  }

  it('refuses, changing nothing, when a person outside the batch was attached to a batch person', async () => {
    const { token, familyId, db, batchId } = await imported('Zeta');
    await insertPerson(db, { id: 'outsider', given: 'Newcomer', surname: 'Outsidov', birth: '1900', death: '1950' });
    const fam = (await db.all<{ id: string }>(sql`SELECT id FROM families LIMIT 1`))[0];
    await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('late-child', ${fam.id}, 'outsider', ${NOW})`);

    const res = await callTool(token, 'undo_batch', { family: familyId, batch_id: batchId });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Not undone; nothing was changed');
    expect(res.text).toContain('children');
    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(17);
    expect(await count(db, 'children')).toBe(9);
    expect((await db.all<{ undone_at: string | null }>(sql`SELECT undone_at FROM change_batches WHERE id = ${batchId}`))[0].undone_at).toBeNull();
    expect(await count(db, 'change_batches', "kind = 'undo'")).toBe(0);
  });

  it('refuses when an event added later points at a batch person', async () => {
    const { token, familyId, db, batchId } = await imported('Eta');
    const p = (await db.all<{ id: string }>(sql`SELECT id FROM persons LIMIT 1`))[0];
    await db.run(sql`INSERT INTO events (id, event_type, person_id, created_at, updated_at) VALUES ('late-ev', 'residence', ${p.id}, ${NOW}, ${NOW})`);
    const res = await callTool(token, 'undo_batch', { family: familyId, batch_id: batchId });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('events');
    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(16);
  });

  it('refuses when a batch person was edited after the import', async () => {
    const { token, familyId, db, batchId } = await imported('Theta');
    const p = (await db.all<{ id: string }>(sql`SELECT id FROM persons LIMIT 1`))[0];
    const later = new Date(Date.now() + 60_000).toISOString();
    await db.run(sql`UPDATE persons SET notes = 'edited by hand', updated_at = ${later} WHERE id = ${p.id}`);
    const res = await callTool(token, 'undo_batch', { family: familyId, batch_id: batchId });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('changed or removed afterwards');
    expect(res.text).toContain(p.id);
    expect(await count(db, 'persons', 'deleted_at IS NULL')).toBe(16);
  });

  it('refuses a batch that does not exist and one made in the UI (no token)', async () => {
    const { token, familyId, db } = await imported('Iota');
    const missing = await callTool(token, 'undo_batch', { family: familyId, batch_id: 'nope' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('No change batch');
    await db.run(sql`INSERT INTO change_batches (id, kind, created_by, token_id, created_at, summary) VALUES ('ui-batch', 'gedcom_import', 'u-alice', NULL, ${NOW}, 'UI import')`);
    const ui = await callTool(token, 'undo_batch', { family: familyId, batch_id: 'ui-batch' });
    expect(ui.isError).toBe(true);
    expect(ui.text).toContain('not made through the Claude connector');
  });
});

describe('scope and role', () => {
  it('refuses every new tool for a token without tree:edit', async () => {
    const token = await seedToken(mcp, ['research', 'promote']);
    const calls: Array<[string, Record<string, unknown>]> = [
      ['create_family', { name: 'Nope' }],
      ['import_gedcom', { family: 'f1', text: GED, mode: 'preview' }],
      ['import_gedcom', { family: 'f1', text: GED, mode: 'commit', hash: 'x' }],
      ['undo_batch', { family: 'f1', batch_id: 'b' }],
      ['update_person', { family: 'f1', person_id: 'p', version: 1, reason: 'Because.', user_supplied: true, notes: 'x' }],
      ['merge_people', { family: 'f1', keep_id: 'a', merge_id: 'b', mode: 'preview' }],
      ['add_photo', { family: 'f1', person_id: 'p', image_url: 'https://example.org/a.jpg', reason: 'Because.', user_supplied: true }],
    ];
    for (const [name, args] of calls) {
      const res = await callTool(token, name, args);
      expect(res.isError, name).toBe(true);
      expect(res.text, name).toContain("'tree:edit' scope");
    }
    const list = await callTool(token, 'list_families', {});
    expect(list.data.families).toHaveLength(1);
  });

  it('refuses import_gedcom and undo_batch to a viewer and an editor even with tree:edit', async () => {
    const token = await editToken();
    for (const role of ['viewer', 'editor'] as const) {
      await mcp.central.update(centralSchema.familyMembers).set({ role }).run();
      const imp = await callTool(token, 'import_gedcom', { family: 'f1', text: GED, mode: 'preview' });
      expect(imp.isError, role).toBe(true);
      expect(imp.text, role).toContain('Not allowed');
      const undo = await callTool(token, 'undo_batch', { family: 'f1', batch_id: 'b' });
      expect(undo.isError, role).toBe(true);
      expect(undo.text, role).toContain('Not allowed');
    }
    expect(await count(mcp.familyDb, 'persons')).toBe(0);
  });
});
