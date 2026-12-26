/**
 * log_search writes to the same search_attempts table as the Research log tab,
 * with the same validation, and list_research(person_id) returns the log.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool, NOW } from './harness';
import { listSearchAttempts } from '@/lib/research/search-attempts';
import { revalidateTag } from 'next/cache';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-searchlog-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850', death: '1920' });
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: 'Zzlivingtestova', living: true, birth: '1960' });
    await db.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES ('11111111-1111-4111-8111-111111111111', 'Karl origins', 'active', 'p-karl', 'u-alice', ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO research_threads (id, title, status, created_by, created_at, updated_at) VALUES ('22222222-2222-4222-8222-222222222222', 'Loose question', 'active', 'u-alice', ${NOW}, ${NOW})`);
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);
const SEEDED = '11111111-1111-4111-8111-111111111111';
const NO_SEED = '22222222-2222-4222-8222-222222222222';
const NOTES_MESSAGE = 'notes required for negative or inconclusive outcomes';

describe('log_search', () => {
  it('writes an attempt that the Research log query returns, and revalidates the person tag', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'log_search', { person_id: 'p-karl', searches: [{ source: 'archive', source_label: 'Testville State Archive', query: 'Exampleson Karl 1850', outcome: 'negative', notes: 'No entry in the 1850 register' }] });
    expect(res.isError).toBe(false);
    expect(res.data).toMatchObject({ personId: 'p-karl', logged: [{ outcome: 'negative' }] });
    const { items } = await listSearchAttempts(mcp.familyDb, { personId: 'p-karl', limit: 50 });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: res.data.logged[0].id, personId: 'p-karl', providerKind: 'archive', providerLabel: 'Testville State Archive',
      query: 'Exampleson Karl 1850', outcome: 'negative', notes: 'No entry in the 1850 register', createdBy: 'u-alice',
    });
    expect(revalidateTag).toHaveBeenCalledWith('search-attempts:person:p-karl', 'max');
  });

  it('rejects a negative outcome without notes with the UI validator message', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'log_search', { person_id: 'p-karl', searches: [{ source: 'ancestry', query: 'karl', outcome: 'inconclusive' }] });
    expect(res.isError).toBe(true);
    expect(res.text).toContain(NOTES_MESSAGE);
  });

  it('saves several searches in one call, or none when one of them is wrong', async () => {
    const token = await seedToken();
    const count = async () => (await listSearchAttempts(mcp.familyDb, { personId: 'p-karl', limit: 50 })).items.length;
    const before = await count();
    const good = { source: 'other', source_label: 'Web search', query: 'Exampleson Testville', outcome: 'negative', notes: 'Only namesakes.' };
    const bad = await callTool(token, 'log_search', { person_id: 'p-karl', searches: [good, { ...good, notes: undefined }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain(`searches[1].notes: ${NOTES_MESSAGE}`);
    expect(await count()).toBe(before);

    const ok = await callTool(token, 'log_search', { person_id: 'p-karl', searches: [good, { ...good, query: 'Exampleson forum' }] });
    expect(ok.data.logged.map((l: { query: string }) => l.query)).toEqual(['Exampleson Testville', 'Exampleson forum']);
    expect(await count()).toBe(before + 2);
  });

  it('takes the person from the thread seed person and logs a thread event', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'log_search', { thread_id: SEEDED, searches: [{ source: 'familysearch', query: 'karl exampleson', outcome: 'found' }] });
    expect(res.isError).toBe(false);
    expect(res.data.personId).toBe('p-karl');
    const events = await mcp.familyDb.all<{ event_type: string }>(sql`SELECT event_type FROM research_thread_events WHERE thread_id = ${SEEDED} AND event_type = 'note_added'`);
    expect(events.length).toBeGreaterThan(0);
  });

  it('explains when neither person_id nor the thread gives a person', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'log_search', { thread_id: NO_SEED, searches: [{ source: 'familysearch', outcome: 'found' }] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/person_id/);
    const none = await callTool(token, 'log_search', { searches: [{ source: 'familysearch', outcome: 'found' }] });
    expect(none.isError).toBe(true);
  });

  it('rejects an unknown thread', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'log_search', { person_id: 'p-karl', thread_id: '33333333-3333-4333-8333-333333333333', searches: [{ source: 'other', outcome: 'found' }] });
    expect(res.isError).toBe(true);
  });

  it('refuses a living person', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'log_search', { person_id: 'p-live', searches: [{ source: 'archive', outcome: 'found' }] });
    expect(res.isError).toBe(true);
    expect(res.text).toBe('This person may be living. Ancstra does not research living people through the connector.');
  });
});

describe('list_research with person_id', () => {
  it('includes the search log, newest first, with a cap flag', async () => {
    const token = await seedToken();
    await mcp.familyDb.run(sql`DELETE FROM search_attempts`);
    for (let i = 0; i < 52; i++) {
      await callTool(token, 'log_search', { person_id: 'p-karl', searches: [{ source: 'wikitree', query: `q${i}`, outcome: 'found', searched_at: new Date(Date.UTC(2020, 0, 1, 0, i)).toISOString() }] });
    }
    const res = await callTool(token, 'list_research', { person_id: 'p-karl' });
    expect(res.data.searchLog.items).toHaveLength(50);
    expect(res.data.searchLog.truncated).toBe(true);
    expect(res.data.searchLog.items[0]).toMatchObject({ source: 'wikitree', query: 'q51', outcome: 'found' });
    expect(res.data.searchLog.items[0].date).toBeTruthy();
    const noPerson = await callTool(token, 'list_research', {});
    expect(noPerson.data.searchLog).toBeUndefined();
  });
});
