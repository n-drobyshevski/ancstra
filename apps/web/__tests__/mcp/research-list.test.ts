/** list_research filters, excerpt preview and cursor pagination. */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool } from './harness';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-list-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850', death: '1920' });
  },
  // Each test starts from an empty research layer.
  beforeEachTest: async ({ familyDb }) => {
    for (const t of ['research_thread_events', 'search_attempts', 'research_facts', 'factsheet_links', 'research_item_persons', 'factsheets', 'research_items', 'research_threads']) {
      await familyDb.run(sql.raw(`DELETE FROM ${t}`));
    }
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

let n = 0;
async function source(token: string, over: { title?: string; excerpt?: string; threadId?: string } = {}) {
  n += 1;
  const res = await callTool(token, 'save_source', {
    title: over.title ?? `Parish register entry ${n}`,
    url: `https://example.org/records/${n}-${Math.random().toString(36).slice(2)}`,
    excerpt: over.excerpt ?? `Entry ${n}: Karl, son of Piotr Exampleson, baptised in Testville in 1850.`,
    thread_id: over.threadId,
  });
  expect(res.isError).toBe(false);
  return res.data.sourceId as string;
}

describe('list_research', () => {
  it('keeps the existing fields and adds an excerpt preview of about 200 characters', async () => {
    const token = await seedToken();
    const long = `${'Karl Exampleson was baptised in Testville. '.repeat(20)}END`;
    const id = await source(token, { excerpt: long });
    const short = await source(token, { excerpt: 'A short excerpt of exactly this text.' });
    const res = await callTool(token, 'list_research', {});
    expect(res.isError).toBe(false);
    const byId = Object.fromEntries(res.data.sources.map((s: { id: string }) => [s.id, s]));
    expect(byId[id]).toMatchObject({ id, status: 'collected', title: expect.any(String), url: expect.any(String), createdAt: expect.any(String) });
    expect(byId[id].excerpt.length).toBeLessThanOrEqual(201);
    expect(byId[id].excerpt.endsWith('…')).toBe(true);
    expect(byId[id].excerpt).not.toContain('END');
    expect(byId[short].excerpt).toBe('A short excerpt of exactly this text.');
    expect(res.data).toHaveProperty('factsheets');
    expect(res.data).toHaveProperty('threads');
    expect(res.data.nextCursor).toBeNull();
  });

  it('pages with an opaque cursor: default 25, no repeats, nextCursor null at the end', async () => {
    const token = await seedToken();
    const ids: string[] = [];
    for (let i = 0; i < 27; i++) ids.push(await source(token));
    const first = await callTool(token, 'list_research', {});
    expect(first.data.sources).toHaveLength(25);
    expect(first.data.nextCursor).toEqual(expect.any(String));
    const second = await callTool(token, 'list_research', { cursor: first.data.nextCursor });
    expect(second.data.sources).toHaveLength(2);
    expect(second.data.nextCursor).toBeNull();
    const all = [...first.data.sources, ...second.data.sources].map((s: { id: string }) => s.id);
    expect(new Set(all).size).toBe(27);
    expect([...all].sort()).toEqual([...ids].sort());

    const small = await callTool(token, 'list_research', { limit: 10 });
    expect(small.data.sources).toHaveLength(10);
    expect((await callTool(token, 'list_research', { limit: 101 })).isError).toBe(true);
    const bad = await callTool(token, 'list_research', { cursor: 'garbage' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('cursor');
  });

  it('pages factsheets too', async () => {
    const token = await seedToken();
    for (let i = 0; i < 5; i++) await callTool(token, 'build_factsheet', { title: `Karl reading ${i}` });
    const first = await callTool(token, 'list_research', { limit: 2 });
    expect(first.data.factsheets).toHaveLength(2);
    expect(first.data.nextCursor).not.toBeNull();
    const last = await callTool(token, 'list_research', { limit: 2, cursor: (await callTool(token, 'list_research', { limit: 2, cursor: first.data.nextCursor })).data.nextCursor });
    expect(last.data.factsheets).toHaveLength(1);
    expect(last.data.nextCursor).toBeNull();
  });

  it('q searches titles, excerpts and fact values, and treats % and _ as plain characters', async () => {
    const token = await seedToken();
    const a = await source(token, { title: 'Census of Testville 1900', excerpt: 'Household 4 in the census returns for the district.' });
    const b = await source(token, { title: 'Register', excerpt: 'Anna was baptised in the village of Zlotowo.' });
    const c = await source(token, { title: 'Plain', excerpt: 'Nothing special is written on this page at all.' });
    const d = await source(token, { title: '100% complete register', excerpt: 'Another excerpt about nothing in particular here.' });
    await callTool(token, 'add_facts', { source_id: c, facts: [{ type: 'birth_place', value: 'Wolfsburgia', confidence: 'low' }] });
    await callTool(token, 'build_factsheet', { title: 'Anna of Zlotowo' });

    const ids = async (q: string) => (await callTool(token, 'list_research', { q })).data.sources.map((s: { id: string }) => s.id).sort();
    expect(await ids('census')).toEqual([a]);
    expect(await ids('zlotowo')).toEqual([b]);
    expect(await ids('wolfsburgia')).toEqual([c]);
    expect(await ids('100%')).toEqual([d]);
    expect(await ids('%')).toEqual([d]);
    expect(await ids('_')).toEqual([]);
    expect(await ids("x' OR '1'='1")).toEqual([]);
    const res = await callTool(token, 'list_research', { q: 'zlotowo' });
    expect(res.data.factsheets.map((f: { title: string }) => f.title)).toEqual(['Anna of Zlotowo']);
  });

  it('thread_id keeps what belongs to that thread; status filters factsheets', async () => {
    const token = await seedToken();
    const t1 = (await callTool(token, 'start_thread', { title: 'Karl origins', person_id: 'p-karl' })).data.threadId as string;
    await callTool(token, 'start_thread', { title: 'Another question' });
    const inThread = await source(token, { threadId: t1 });
    await source(token); // not in a thread
    const sheet = await callTool(token, 'build_factsheet', { title: 'Karl b. 1850', thread_id: t1, ready: true });
    await callTool(token, 'build_factsheet', { title: 'Unrelated draft' });

    const res = await callTool(token, 'list_research', { thread_id: t1 });
    expect(res.data.sources.map((s: { id: string }) => s.id)).toEqual([inThread]);
    expect(res.data.factsheets.map((f: { id: string }) => f.id)).toEqual([sheet.data.factsheetId]);
    expect(res.data.threads.map((t: { id: string }) => t.id)).toEqual([t1]);

    const ready = await callTool(token, 'list_research', { status: 'ready' });
    expect(ready.data.factsheets.map((f: { id: string }) => f.id)).toEqual([sheet.data.factsheetId]);
    const dismissed = await callTool(token, 'list_research', { status: 'dismissed' });
    expect(dismissed.data.factsheets).toEqual([]);
    expect((await callTool(token, 'list_research', { status: 'bogus' })).isError).toBe(true);
  });

  it('lists paused threads with the active ones, and closed ones only when the text matches', async () => {
    const token = await seedToken();
    const start = async (title: string, status?: string) => {
      const res = await callTool(token, 'start_thread', { title });
      if (status) await callTool(token, 'update_thread', { thread_id: res.data.threadId, status, summary: 'Done.', reason: 'For the list.' });
      return res.data.threadId as string;
    };
    const [active, paused, resolved] = [await start('Mill lease one'), await start('Mill lease two', 'paused'), await start('Mill lease three', 'resolved')];
    const ids = async (args: Record<string, unknown>) => (await callTool(token, 'list_research', args)).data.threads.map((t: { id: string }) => t.id);
    const open = await ids({});
    expect(open).toEqual(expect.arrayContaining([active, paused]));
    expect(open).not.toContain(resolved);
    expect((await ids({ q: 'mill lease' })).sort()).toEqual([active, paused, resolved].sort());
  });
});
