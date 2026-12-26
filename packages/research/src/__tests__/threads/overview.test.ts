import { afterEach, beforeEach, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addEvent, getThreadFeed, getThreadOverview, listThreads, listThreadsWithCounts, resumeThread } from '../../threads';
import { openTestFamilyDb, type TestFamilyDb } from '../helpers/family-db';

let t: TestFamilyDb;
beforeEach(async () => {
  t = await openTestFamilyDb();
  await t.person('ivan', 'Иван');
  await t.person('pyotr', 'Пётр');
  await t.thread('t1', 'Родители Петра');
  await t.db.run(sql`UPDATE research_threads SET seed_person_id = 'pyotr' WHERE id = 't1'`);
  await t.item('i1', 'Register', 'https://example.org');
  await t.sheet('fs', { title: 'Иван', thread: 't1', status: 'ready' });
  await t.sheet('done', { title: 'Анна', thread: 't1', status: 'promoted' });
  await t.proposal('p1', 'ivan', 'pyotr', 'parent_name', { thread: 't1' });
  await t.db.run(sql`INSERT INTO search_attempts (id, person_id, thread_id, provider_kind, query, searched_at, outcome, created_by, created_at, updated_at)
    VALUES ('s1', 'pyotr', 't1', 'archive', 'Testov', 1767225600000, 'negative', 'u', 0, 0)`);
});
afterEach(() => t.close());

const event = (input: Partial<Parameters<typeof addEvent>[1]>) =>
  addEvent(t.db, { threadId: 't1', eventType: 'note_added', actorId: 'u', ...input });

it('finds a thread by a Russian title in any letter case', async () => {
  expect(await listThreads(t.db, { q: 'родители ПЕТРА' })).toHaveLength(1);
  expect(await listThreads(t.db, { q: 'сёстры' })).toEqual([]);
});

it('lists threads with the person and counts', async () => {
  await event({ eventType: 'item_attached', researchItemId: 'i1' });
  await event({ eventType: 'item_attached', researchItemId: 'i1' });
  expect(await listThreadsWithCounts(t.db)).toEqual([expect.objectContaining({
    id: 't1', seedPerson: expect.objectContaining({ id: 'pyotr', name: 'Пётр Testov' }),
    sourceCount: 1, searchCount: 1, factsheetCount: 2, openCount: 2,
  })]);
});

it('describes one thread with names, factsheets without proposals, and searches', async () => {
  await event({ personId: 'ivan' });
  const o = (await getThreadOverview(t.db, 't1'))!;
  expect(o.seedPerson?.name).toBe('Пётр Testov');
  expect(o.people.map((p) => p.name)).toEqual(['Иван Testov']);
  expect(o.factsheets.map((f) => [f.title, f.status])).toEqual([['Анна', 'promoted'], ['Иван', 'ready']]);
  expect(o.searches).toEqual([expect.objectContaining({ query: 'Testov', outcome: 'negative', searchedAt: '2026-01-01T00:00:00.000Z' })]);
  expect(o.openCount).toBe(2);
  expect(await getThreadOverview(t.db, 'nope')).toBeNull();
});

it('names what each event is about', async () => {
  await event({ eventType: 'item_attached', researchItemId: 'i1', payload: { via: 'mcp' } });
  await event({ factsheetId: 'fs', personId: 'ivan', reason: ' My note ' });
  await event({ reason: 'Searched archive: negative', payload: { via: 'mcp', kind: 'search_logged', searchAttemptId: 's1' } });
  await event({ payload: { kind: 'something_new' } });
  await resumeThread(t.db, 't1', 'u');
  const { events } = await getThreadFeed(t.db, 't1');
  const byType = Object.fromEntries(events.map((e) => [e.type, e]));
  expect(byType.item_attached).toMatchObject({ byAssistant: true, source: { title: 'Register', url: 'https://example.org' } });
  expect(byType.search_logged).toMatchObject({ note: null, search: { providerKind: 'archive', query: 'Testov', outcome: 'negative' } });
  expect(byType.thread_resumed).toMatchObject({ note: null, byAssistant: false });
  expect(events.filter((e) => e.type === 'note_added').map((e) => e.note)).toEqual(expect.arrayContaining(['My note', null]));
  expect(events.find((e) => e.note === 'My note')).toMatchObject({ factsheet: { title: 'Иван' }, person: { name: 'Иван Testov' } });
});
