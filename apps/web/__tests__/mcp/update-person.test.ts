/**
 * update_person through the real /api/mcp route (ADR-021): optimistic version,
 * reason + source, living people, change batch and undo_batch.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { setupMcpFamily, insertPerson, seedToken, callTool, rpc, NOW } from './harness';

const SURNAME = 'Zzupdatetestov';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-update-person-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-anna', given: 'Anna', surname: 'Exampleova', sex: 'F', birth: '1850', birthPlace: 'Testville' });
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: SURNAME, living: true, birth: '1960' });
    await db.run(sql`INSERT INTO research_items (id, title, url, full_text, discovery_method, created_by, created_at, updated_at) VALUES ('ri-1', 'Parish register of Testville', 'https://example.org/reg/1', 'Anna Exampleova, b. 1851', 'manual', 'u-alice', ${NOW}, ${NOW})`);
  },
  beforeEachTest: async ({ familyDb }) => {
    // each test starts from the same rows
    await familyDb.run(sql`UPDATE persons SET version = 1, updated_at = ${NOW}, notes = NULL, sex = 'F' WHERE id = 'p-anna'`);
    await familyDb.run(sql`UPDATE person_names SET given_name = 'Anna', surname = 'Exampleova' WHERE person_id = 'p-anna'`);
    await familyDb.run(sql`DELETE FROM events WHERE person_id = 'p-anna' AND event_type = 'death'`);
    await familyDb.run(sql`UPDATE events SET date_original = '1850', place_text = 'Testville', updated_at = ${NOW} WHERE id = 'b-p-anna'`);
    await familyDb.run(sql`DELETE FROM source_citations`);
    await familyDb.run(sql`DELETE FROM sources`);
    await familyDb.run(sql`DELETE FROM change_batch_items`);
    await familyDb.run(sql`DELETE FROM change_batches`);
    await familyDb.run(sql`UPDATE persons SET version = 1, updated_at = ${NOW} WHERE id = 'p-live'`);
  },
});

const tokens = new Map<string, string>();
beforeEach(() => tokens.clear());
const tokenFor = async (...scopes: string[]) => {
  const key = scopes.join(',');
  if (!tokens.has(key)) tokens.set(key, await seedToken(mcp, scopes));
  return tokens.get(key)!;
};
const editToken = () => tokenFor('research', 'tree:edit');
const BASE = { family: 'f1', person_id: 'p-anna', version: 1, reason: 'The parish register gives 1851.', user_supplied: true };
const call = async (args: Record<string, unknown>, token?: string) => callTool(token ?? (await editToken()), 'update_person', { ...BASE, ...args });

const anna = async () => ({
  person: (await mcp.familyDb.all<Record<string, unknown>>(sql`SELECT * FROM persons WHERE id = 'p-anna'`))[0],
  name: (await mcp.familyDb.all<Record<string, unknown>>(sql`SELECT given_name, surname FROM person_names WHERE person_id = 'p-anna'`))[0],
  events: await mcp.familyDb.all<Record<string, unknown>>(sql`SELECT event_type, date_original, place_text FROM events WHERE person_id = 'p-anna' ORDER BY event_type`),
});

describe('update_person', () => {
  it('stores the parsed modifier with the date, and exact again for a plain year', async () => {
    const mod = async () => (await mcp.familyDb.all<{ date_original: string; date_modifier: string | null }>(
      sql`SELECT date_original, date_modifier FROM events WHERE id = 'b-p-anna'`))[0];
    expect((await call({ birth_date: 'BEF 1900' })).isError).toBe(false);
    expect(await mod()).toEqual({ date_original: 'BEF 1900', date_modifier: 'before' });
    expect((await call({ version: 2, birth_date: '1900' })).isError).toBe(false);
    expect(await mod()).toEqual({ date_original: '1900', date_modifier: 'exact' });
  });

  it('is listed with a title and write annotations', async () => {
    const { body } = await rpc(await editToken(), 'tools/list');
    const tool = (body.result.tools as Array<{ name: string; title?: string; annotations: Record<string, boolean> }>).find((t) => t.name === 'update_person')!;
    expect(tool.title).toBeTruthy();
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  it('get_person returns the version', async () => {
    const res = await callTool(await editToken(), 'get_person', { person_id: 'p-anna' });
    expect(res.data.version).toBe(1);
    const live = await callTool(await editToken(), 'get_person', { person_id: 'p-live' });
    expect(live.data).toMatchObject({ id: 'p-live', version: 1, living: true });
    expect(JSON.stringify(live.data)).not.toContain(SURNAME);
  });

  it('updates fields; undefined keeps, empty string clears; records a batch and an activity entry', async () => {
    const res = await call({ given_name: 'Hanna', birth_date: '1851', birth_place: '', death_date: '1920', death_place: 'Newtown', notes: 'Midwife.' });
    expect(res.isError).toBe(false);
    expect(res.data).toMatchObject({ id: 'p-anna', version: 2, changed: expect.arrayContaining(['given_name', 'birth_date', 'birth_place', 'death_date', 'death_place', 'notes']) });
    expect(res.data.batchId).toEqual(expect.any(String));
    const after = await anna();
    expect(after.name).toEqual({ given_name: 'Hanna', surname: 'Exampleova' }); // surname untouched
    expect(after.person).toMatchObject({ version: 2, sex: 'F', notes: 'Midwife.' });
    expect(after.events).toEqual([
      { event_type: 'birth', date_original: '1851', place_text: null },
      { event_type: 'death', date_original: '1920', place_text: 'Newtown' },
    ]);
    // clearing notes with an empty string
    const cleared = await call({ version: 2, notes: '' });
    expect(cleared.data.version).toBe(3);
    expect((await anna()).person.notes).toBeNull();
    // person_summary refreshed
    const summary = await mcp.familyDb.all<Record<string, unknown>>(sql`SELECT given_name, birth_date, death_date FROM person_summary WHERE person_id = 'p-anna'`);
    expect(summary[0]).toMatchObject({ given_name: 'Hanna', birth_date: '1851', death_date: '1920' });

    const batch = (await mcp.familyDb.all<Record<string, unknown>>(sql`SELECT * FROM change_batches WHERE id = ${res.data.batchId}`))[0];
    expect(batch).toMatchObject({ kind: 'person_update', token_id: 'tok-research-tree:edit' });
    expect(String(batch.summary)).toContain('The parish register gives 1851.');
    const feed = (await mcp.central.select().from(centralSchema.activityFeed).all()).filter((a) => a.action === 'person_edited');
    expect(feed).toHaveLength(2);
    expect(JSON.parse(feed[0].metadata!)).toMatchObject({ via: 'mcp', tokenId: 'tok-research-tree:edit', batchId: res.data.batchId, reason: 'The parish register gives 1851.' });
  });

  it('refuses a stale version and returns the current version and values', async () => {
    await call({ notes: 'first' });
    const stale = await call({ notes: 'second', given_name: 'Nobody' }); // still version 1
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('stale');
    expect(stale.text).toContain('"version":2');
    expect(stale.text).toContain('first');
    expect((await anna()).name.given_name).toBe('Anna');
  });

  it('needs a reason, and a source or user_supplied', async () => {
    const noSource = await callTool(await editToken(), 'update_person', { family: 'f1', person_id: 'p-anna', version: 1, reason: 'Because.', notes: 'x' });
    expect(noSource.isError).toBe(true);
    expect(noSource.text).toMatch(/source_id|user_supplied/);
    const noReason = await callTool(await editToken(), 'update_person', { family: 'f1', person_id: 'p-anna', version: 1, user_supplied: true, notes: 'x' });
    expect(noReason.isError).toBe(true);
    const unknownSource = await call({ user_supplied: undefined, source_id: 'ri-nope', notes: 'x' });
    expect(unknownSource.isError).toBe(true);
    const empty = await call({});
    expect(empty.isError).toBe(true);
    expect((await anna()).person.version).toBe(1);
  });

  it('cites an existing research item like the UI does (a source and a citation on the person)', async () => {
    const res = await call({ user_supplied: undefined, source_id: 'ri-1', death_date: '1920' });
    expect(res.isError).toBe(false);
    expect(res.data.citationId).toEqual(expect.any(String));
    const cit = await mcp.familyDb.all<Record<string, unknown>>(sql`SELECT sc.person_id, s.title, s.repository_url, sc.citation_text FROM source_citations sc JOIN sources s ON s.id = sc.source_id`);
    expect(cit).toEqual([{ person_id: 'p-anna', title: 'Parish register of Testville', repository_url: 'https://example.org/reg/1', citation_text: 'The parish register gives 1851.' }]);
  });

  it('refuses a living person without user_named_person; with it the response is the id only', async () => {
    const refused = await call({ person_id: 'p-live', notes: 'x' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('user_named_person');
    expect(refused.text).not.toContain(SURNAME);
    expect((await mcp.familyDb.all<{ version: number }>(sql`SELECT version FROM persons WHERE id = 'p-live'`))[0].version).toBe(1);

    const ok = await call({ person_id: 'p-live', notes: 'Named by the user.', surname: `${SURNAME}ova`, user_named_person: true });
    expect(ok.isError).toBe(false);
    expect(Object.keys(ok.data).sort()).toEqual(['batchId', 'changed', 'id', 'version']);
    expect(ok.text).not.toContain(SURNAME);
    const stale = await call({ person_id: 'p-live', notes: 'again', user_named_person: true });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('"version":2');
    expect(stale.text).not.toContain(SURNAME);
  });

  it('is refused for a viewer and for a token without tree:edit', async () => {
    const research = await call({ notes: 'x' }, await tokenFor('research'));
    expect(research.isError).toBe(true);
    expect(research.text).toContain("'tree:edit' scope");
    await mcp.central.update(centralSchema.familyMembers).set({ role: 'viewer' }).run();
    const viewer = await call({ notes: 'x' });
    expect(viewer.isError).toBe(true);
    expect(viewer.text).toContain('Not allowed');
    await mcp.central.update(centralSchema.familyMembers).set({ role: 'editor' }).run();
    expect((await call({ notes: 'by an editor' })).isError).toBe(false);
  });

  it('undo_batch brings back an event that was emptied', async () => {
    const before = await anna();
    const res = await call({ birth_date: '', birth_place: '' });
    expect(res.isError).toBe(false);
    expect((await anna()).events).toEqual([]);
    const undone = await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId });
    expect(undone.isError).toBe(false);
    expect((await anna()).events).toEqual(before.events);
    expect(await mcp.familyDb.all(sql`SELECT id FROM events WHERE person_id = 'p-anna'`)).toEqual([{ id: 'b-p-anna' }]);
  });

  it('undo_batch restores the previous values and removes what the update created', async () => {
    const before = await anna();
    const res = await call({ user_supplied: undefined, source_id: 'ri-1', given_name: 'Hanna', birth_date: '1851', death_date: '1920', notes: 'Midwife.' });
    expect(res.isError).toBe(false);
    expect((await anna()).events).toHaveLength(2);
    expect(await mcp.familyDb.all(sql`SELECT id FROM source_citations`)).toHaveLength(1);

    const undone = await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId });
    expect(undone.isError).toBe(false);

    const after = await anna();
    expect(after.name).toEqual(before.name);
    expect(after.events).toEqual(before.events);
    expect(after.person).toMatchObject({ sex: before.person.sex, notes: before.person.notes, deleted_at: null });
    expect(Number(after.person.version)).toBeGreaterThan(2); // raised, not reset
    expect(await mcp.familyDb.all(sql`SELECT id FROM source_citations`)).toEqual([]);
    expect(await mcp.familyDb.all(sql`SELECT id FROM sources WHERE title = 'Parish register of Testville'`)).toEqual([]);
    const summary = await mcp.familyDb.all<Record<string, unknown>>(sql`SELECT given_name, death_date FROM person_summary WHERE person_id = 'p-anna'`);
    expect(summary[0]).toMatchObject({ given_name: 'Anna', death_date: null });
    // the removed rows are kept in the undo batch
    const kept = await mcp.familyDb.all<{ table_name: string; action: string; before_json: string }>(
      sql`SELECT table_name, action, before_json FROM change_batch_items WHERE batch_id = ${undone.data.undoBatchId} ORDER BY table_name`);
    expect(kept.filter((k) => k.action === 'deleted').map((k) => k.table_name).sort()).toEqual(['events', 'source_citations', 'sources']);
    expect(kept.every((k) => JSON.parse(k.before_json).id)).toBe(true);
    // a batch is undone once
    expect((await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId })).isError).toBe(true);
  });

  it('undo_batch refuses, changing nothing, after a later edit of the person', async () => {
    const res = await call({ given_name: 'Hanna', death_date: '1920' });
    const later = await call({ version: 2, notes: 'edited later' });
    expect(later.isError).toBe(false);
    const blocked = await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toContain('Not undone');
    expect(blocked.text).toContain('edited after');
    expect(await anna()).toMatchObject({ name: { given_name: 'Hanna' } });
    // the later batch itself can be undone
    expect((await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: later.data.batchId })).isError).toBe(false);
    expect((await anna()).person.notes).toBeNull();
  });

  it('sets and clears the unconfirmed mark, which get_person shows, and undo puts it back', async () => {
    const person = async () => (await callTool(await editToken(), 'get_person', { person_id: 'p-anna' })).data;
    expect(await person()).not.toHaveProperty('unconfirmed');
    const res = await call({ unconfirmed: true, reason: 'No record ties her to this family.' });
    expect(res.data.changed).toEqual(['unconfirmed']);
    expect(await person()).toMatchObject({ unconfirmed: true, version: 2 });

    expect((await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId })).isError).toBe(false);
    expect(await person()).not.toHaveProperty('unconfirmed');
  });

  it('keeps the group for unconfirmed people in step, on undo as well', async () => {
    await mcp.familyDb.run(sql`
      INSERT INTO tree_groups (id, name, color, kind, visible, sort_order, created_by, created_at, updated_at)
      VALUES ('tg-u', 'Unconfirmed', 'amber', 'manual', 1, 0, 'u-alice', '2026-01-01', '2026-01-01')`);
    const members = async () => (await mcp.familyDb.all<{ id: string }>(sql`SELECT person_id AS id FROM tree_group_members WHERE group_id = 'tg-u'`)).map((r) => r.id);
    const res = await call({ unconfirmed: true, reason: 'No record ties her to this family.' });
    expect(res.isError, res.text).toBe(false);
    expect(await members()).toEqual(['p-anna']);
    expect((await callTool(await editToken(), 'undo_batch', { family: 'f1', batch_id: res.data.batchId })).isError).toBe(false);
    expect(await members()).toEqual([]);
  });
});
