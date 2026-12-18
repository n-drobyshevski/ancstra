/**
 * save_source keeps every excerpt of a page: several research_items may share
 * one URL, told apart by a hash of the excerpt (and an optional locator).
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool, NOW } from './harness';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-source-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850' });
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

const PAGE = 'https://forum.example.test/thread/42';
const POST_1 = 'Post #12: Karl Exampleson, a miller, lived in Testville until 1881.';
const POST_2 = 'Post #19: Karl Exampleson married Anna Sampleova in Testville in 1872.';

async function save(token: string, args: Record<string, unknown>) {
  return callTool(token, 'save_source', {
    title: 'Testville genealogy forum, thread 42',
    url: PAGE,
    excerpt: POST_1,
    ...args,
  });
}

const rows = (url: string) =>
  mcp.familyDb.all<{ id: string; title: string; full_text: string; notes: string | null; locator: string | null; excerpt_hash: string | null }>(
    sql`SELECT id, title, full_text, notes, locator, excerpt_hash FROM research_items WHERE url = ${url} ORDER BY created_at, rowid`,
  );

describe('save_source with several excerpts from one page', () => {
  it('creates the first excerpt of a new URL', async () => {
    const token = await seedToken();
    const res = await save(token, { url: 'https://forum.example.test/thread/new', locator: 'post #12' });
    expect(res.isError).toBe(false);
    expect(res.data.status).toBe('created');
    expect(res.data.alreadySaved).toBe(false);
    const [row] = await rows('https://forum.example.test/thread/new');
    expect(row).toMatchObject({ id: res.data.sourceId, locator: 'post #12', full_text: POST_1 });
    expect(row.excerpt_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns the existing id for an exact repeat, even with different spacing and case, and changes nothing', async () => {
    const token = await seedToken();
    const first = await save(token, { url: 'https://forum.example.test/thread/repeat', notes: 'first reading' });
    const again = await save(token, {
      url: 'https://forum.example.test/thread/repeat',
      title: 'A different title',
      notes: 'second reading',
      excerpt: `  ${POST_1.toUpperCase()}\n`.replace('POST #12:', 'post   #12:'),
    });
    expect(again.data).toEqual({ sourceId: first.data.sourceId, status: 'exists', alreadySaved: true });
    const found = await rows('https://forum.example.test/thread/repeat');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ title: 'Testville genealogy forum, thread 42', notes: 'first reading' });
  });

  it('adds a second, different excerpt from the same page as its own source', async () => {
    const token = await seedToken();
    const url = 'https://forum.example.test/thread/two-posts';
    const first = await save(token, { url, locator: 'post #12' });
    const second = await save(token, { url, excerpt: POST_2, locator: 'post #19', notes: 'the marriage' });
    expect(second.isError).toBe(false);
    expect(second.data.status).toBe('added_excerpt');
    expect(second.data.alreadySaved).toBe(false);
    expect(second.data.sourceId).not.toBe(first.data.sourceId);
    const found = await rows(url);
    expect(found.map((r) => r.full_text)).toEqual([POST_1, POST_2]);
    expect(found[1]).toMatchObject({ locator: 'post #19', notes: 'the marriage' });
    // Repeating either one is still a no-op.
    expect((await save(token, { url, excerpt: POST_2 })).data).toMatchObject({ sourceId: second.data.sourceId, status: 'exists' });
    expect((await save(token, { url })).data).toMatchObject({ sourceId: first.data.sourceId, status: 'exists' });
    expect(await rows(url)).toHaveLength(2);
  });

  it('recognises a legacy row without excerpt_hash by hashing its full_text', async () => {
    const url = 'https://forum.example.test/thread/legacy';
    await mcp.familyDb.run(sql`INSERT INTO research_items (id, title, url, full_text, discovery_method, status, created_by, created_at, updated_at) VALUES ('ri-legacy', 'Old save', ${url}, ${POST_1}, 'ai_suggestion', 'collected', 'u-alice', ${NOW}, ${NOW})`);
    const token = await seedToken();
    const repeat = await save(token, { url });
    expect(repeat.data).toEqual({ sourceId: 'ri-legacy', status: 'exists', alreadySaved: true });
    const other = await save(token, { url, excerpt: POST_2 });
    expect(other.data.status).toBe('added_excerpt');
    const legacy = (await rows(url)).find((r) => r.id === 'ri-legacy')!;
    expect(legacy.excerpt_hash).toBeNull(); // existing rows are not rewritten
  });

  it('still tags people on an exact repeat', async () => {
    const token = await seedToken();
    const url = 'https://forum.example.test/thread/tags';
    await save(token, { url });
    await save(token, { url, person_ids: ['p-karl'] });
    const tags = await mcp.familyDb.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM research_item_persons WHERE person_id = 'p-karl'`);
    expect(tags[0].n).toBe(1);
  });
});
