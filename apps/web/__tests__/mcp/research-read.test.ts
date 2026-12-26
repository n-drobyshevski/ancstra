/**
 * get_source, get_thread, update_thread and update_source_notes through the
 * real /api/mcp route.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool, NOW } from './harness';

const SURNAME = 'Zzlivingtestova';
const LIVE_THREAD = '33333333-3333-4333-8333-333333333333';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-read-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850', death: '1920' });
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: SURNAME, living: true, birth: '1960' });
    await db.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES (${LIVE_THREAD}, 'Question about a relative', 'active', 'p-live', 'u-alice', ${NOW}, ${NOW})`);
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

async function sourceWithFacts(token: string, opts: { threadId?: string; url?: string } = {}) {
  const source = await callTool(token, 'save_source', {
    title: 'Parish register, Testville, 1850',
    url: opts.url ?? `https://example.org/records/${Math.random().toString(36).slice(2)}`,
    excerpt: 'Karl, son of Piotr Exampleson and Anna, baptised in Testville on 3 March 1850. Godparents: two neighbours.',
    locator: 'page 12, entry 4',
    notes: 'Entry is clear.',
    person_ids: ['p-karl'],
    thread_id: opts.threadId,
  });
  const facts = await callTool(token, 'add_facts', {
    source_id: source.data.sourceId,
    thread_id: opts.threadId,
    facts: [
      { type: 'birth_date', value: '3 March 1850', confidence: 'medium' },
      { type: 'birth_place', value: 'Testville', confidence: 'medium' },
    ],
  });
  return { sourceId: source.data.sourceId as string, factIds: facts.data.factIds as string[] };
}

describe('get_source', () => {
  it('returns the full excerpt, notes, locator, masked persons and the facts that cite it', async () => {
    const token = await seedToken();
    const { sourceId, factIds } = await sourceWithFacts(token);
    await mcp.familyDb.run(sql`INSERT INTO research_item_persons (research_item_id, person_id) VALUES (${sourceId}, 'p-live')`);
    const sheet = await callTool(token, 'build_factsheet', { title: 'Karl b. 1850', fact_ids: [factIds[0]] });

    const res = await callTool(token, 'get_source', { source_id: sourceId });
    expect(res.isError).toBe(false);
    expect(res.data).toMatchObject({
      id: sourceId,
      title: 'Parish register, Testville, 1850',
      locator: 'page 12, entry 4',
      notes: 'Entry is clear.',
    });
    expect(res.data.url).toMatch(/^https:\/\/example\.org\/records\//);
    expect(res.data.fullText).toContain('Godparents: two neighbours.');
    expect(res.data.savedAt).toEqual(expect.any(String));
    expect(res.data.persons).toEqual(expect.arrayContaining([
      { id: 'p-karl', name: 'Karl Exampleson' },
      { id: 'p-live', name: 'Living person', living: true },
    ]));
    expect(res.text.toLowerCase()).not.toContain(SURNAME.toLowerCase());
    const byId = Object.fromEntries(res.data.facts.map((f: { id: string }) => [f.id, f]));
    expect(byId[factIds[0]]).toMatchObject({
      type: 'birth_date', value: '3 March 1850', confidence: 'medium', factsheetId: sheet.data.factsheetId, status: 'draft',
    });
    expect(byId[factIds[1]]).toMatchObject({ type: 'birth_place', factsheetId: null, status: null });
  });

  it('fails for an unknown source', async () => {
    const res = await callTool(await seedToken(), 'get_source', { source_id: 'nope' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('No saved source nope');
  });
});

describe('update_source_notes', () => {
  it('changes the notes and never the excerpt', async () => {
    const token = await seedToken();
    const { sourceId } = await sourceWithFacts(token);
    const before = await callTool(token, 'get_source', { source_id: sourceId });
    const res = await callTool(token, 'update_source_notes', { source_id: sourceId, notes: 'Handwriting unclear for the godparents.' });
    expect(res.isError).toBe(false);
    const after = await callTool(token, 'get_source', { source_id: sourceId });
    expect(after.data.notes).toBe('Handwriting unclear for the godparents.');
    expect(after.data.fullText).toBe(before.data.fullText);
  });

  it('refuses an attempt to pass a new excerpt', async () => {
    const token = await seedToken();
    const { sourceId } = await sourceWithFacts(token);
    const res = await callTool(token, 'update_source_notes', { source_id: sourceId, notes: 'x', full_text: 'A rewritten quotation of the register entry.' });
    expect(res.isError).toBe(true);
    const row = await mcp.familyDb.get<{ full_text: string }>(sql`SELECT full_text FROM research_items WHERE id = ${sourceId}`);
    expect(row?.full_text).toContain('Godparents: two neighbours.');
  });

  it('fails for an unknown source', async () => {
    const res = await callTool(await seedToken(), 'update_source_notes', { source_id: 'nope', notes: 'x' });
    expect(res.isError).toBe(true);
  });
});

describe('get_thread', () => {
  it('returns the question, status, masked seed person, factsheets, search log and a paged timeline', async () => {
    const token = await seedToken();
    const thread = await callTool(token, 'start_thread', { title: 'Where was Karl baptised?', person_id: 'p-karl', summary: 'Start with the parish.' });
    const threadId = thread.data.threadId as string;
    const { factIds } = await sourceWithFacts(token, { threadId });
    const sheet = await callTool(token, 'build_factsheet', { title: 'Karl b. 1850', fact_ids: factIds, thread_id: threadId });
    await callTool(token, 'log_search', { thread_id: threadId, searches: [{ source: 'archive', source_label: 'Testville State Archive', query: 'Exampleson 1850', outcome: 'found' }] });
    for (let i = 0; i < 25; i++) {
      await mcp.familyDb.run(sql`INSERT INTO research_thread_events (id, thread_id, event_type, actor_id, reason, occurred_at) VALUES (${`ev-${i}`}, ${threadId}, 'note_added', 'u-alice', ${`note ${i}`}, ${`2030-01-01T00:00:${String(i).padStart(2, '0')}.000Z`})`);
    }

    const first = await callTool(token, 'get_thread', { thread_id: threadId });
    expect(first.isError).toBe(false);
    expect(first.data).toMatchObject({
      id: threadId, title: 'Where was Karl baptised?', summary: 'Start with the parish.', status: 'active',
      seedPerson: { id: 'p-karl', name: 'Karl Exampleson' },
    });
    expect(first.data.factsheets).toEqual([{ id: sheet.data.factsheetId, title: 'Karl b. 1850', status: 'draft' }]);
    expect(first.data.searchLog.items).toHaveLength(1);
    expect(first.data.searchLog.items[0]).toMatchObject({ query: 'Exampleson 1850', outcome: 'found' });
    expect(first.data.timeline.events).toHaveLength(20);
    expect(first.data.timeline.events[0].reason).toBe('note 24'); // newest first
    expect(first.data.timeline.nextCursor).toEqual(expect.any(String));

    const second = await callTool(token, 'get_thread', { thread_id: threadId, cursor: first.data.timeline.nextCursor });
    const seen = new Set(first.data.timeline.events.map((e: { id: string }) => e.id));
    expect(second.data.timeline.events.length).toBeGreaterThan(0);
    for (const e of second.data.timeline.events) expect(seen.has(e.id)).toBe(false);
    expect(second.data.timeline.nextCursor).toBeNull();
    expect(second.data.factsheets).toBeUndefined(); // only the first page carries the header
  });

  it('shows a living seed person as an id only', async () => {
    const res = await callTool(await seedToken(), 'get_thread', { thread_id: LIVE_THREAD });
    expect(res.data.seedPerson).toEqual({ id: 'p-live', name: 'Living person', living: true });
    expect(res.text.toLowerCase()).not.toContain(SURNAME.toLowerCase());
  });

  it('rejects a bad cursor and an unknown thread', async () => {
    const token = await seedToken();
    expect((await callTool(token, 'get_thread', { thread_id: 'nope' })).isError).toBe(true);
    const res = await callTool(token, 'get_thread', { thread_id: LIVE_THREAD, cursor: 'garbage' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('cursor');
  });
});

describe('update_thread', () => {
  async function newThread(token: string) {
    return (await callTool(token, 'start_thread', { title: 'Parents of Karl Exampleson', person_id: 'p-karl' })).data.threadId as string;
  }
  const events = (threadId: string, type: string) =>
    mcp.familyDb.all<{ reason: string | null }>(sql`SELECT reason FROM research_thread_events WHERE thread_id = ${threadId} AND event_type = ${type}`);

  it('changes the title and summary without a reason', async () => {
    const token = await seedToken();
    const id = await newThread(token);
    const res = await callTool(token, 'update_thread', { thread_id: id, title: 'Parents of Karl E.', summary: 'Checked the 1850 register.' });
    expect(res.isError).toBe(false);
    const got = await callTool(token, 'get_thread', { thread_id: id });
    expect(got.data).toMatchObject({ title: 'Parents of Karl E.', summary: 'Checked the 1850 register.', status: 'active' });
  });

  it('requires a reason for a status change and records it', async () => {
    const token = await seedToken();
    const id = await newThread(token);
    const noReason = await callTool(token, 'update_thread', { thread_id: id, status: 'resolved' });
    expect(noReason.isError).toBe(true);
    expect(noReason.text).toContain('reason');

    expect((await callTool(token, 'update_thread', { thread_id: id, status: 'paused', reason: 'Waiting for the archive to reply.' })).isError).toBe(false);
    expect(await events(id, 'thread_paused')).toEqual([{ reason: 'Waiting for the archive to reply.' }]);
    expect((await callTool(token, 'update_thread', { thread_id: id, status: 'active', reason: 'The archive replied.' })).isError).toBe(false);
    expect((await events(id, 'note_added')).map((e) => e.reason)).toContain('The archive replied.');
    expect((await callTool(token, 'update_thread', { thread_id: id, status: 'resolved', reason: 'Parents found in the register.' })).isError).toBe(false);
    expect(await events(id, 'thread_resolved')).toEqual([{ reason: 'Parents found in the register.' }]);
    const got = await callTool(token, 'get_thread', { thread_id: id });
    expect(got.data.status).toBe('resolved');
    expect(got.data.statusReason).toBe('Parents found in the register.');
    expect(got.data.closedAt).toEqual(expect.any(String));

    const id2 = await newThread(token);
    expect((await callTool(token, 'update_thread', { thread_id: id2, status: 'abandoned', reason: 'No records survive.' })).isError).toBe(false);
    expect(await events(id2, 'thread_abandoned')).toEqual([{ reason: 'No records survive.' }]);
  });

  it('refuses a change that changes nothing, a bad status and an unknown thread', async () => {
    const token = await seedToken();
    const id = await newThread(token);
    expect((await callTool(token, 'update_thread', { thread_id: id })).isError).toBe(true);
    expect((await callTool(token, 'update_thread', { thread_id: id, status: 'active', reason: 'Already active.' })).isError).toBe(true);
    expect((await callTool(token, 'update_thread', { thread_id: id, status: 'closed', reason: 'x' })).isError).toBe(true);
    expect((await callTool(token, 'update_thread', { thread_id: 'nope', title: 'Whatever title' })).isError).toBe(true);
  });
});
