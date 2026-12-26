/** Saving, changing and reading records through their routes, on the real family schema. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';

vi.mock('@/lib/auth/api-guard', () => ({
  withAuth: vi.fn(),
  handleAuthError: (err: unknown) => { throw err; },
}));
vi.mock('@/lib/research/active-thread-server', () => ({ getActiveThreadIdFromCookies: vi.fn(async () => null) }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));
vi.mock('@ancstra/research/read-page', async (original) => ({ ...(await original<object>()), readPage: vi.fn() }));

import { PageError, readPage } from '@ancstra/research/read-page';
import { POST as save } from '@/app/api/research/items/route';
import { DELETE as remove, PATCH as change } from '@/app/api/research/items/[id]/route';
import { DELETE as unlink, POST as link } from '@/app/api/research/items/[id]/persons/route';
import { POST as addFact } from '@/app/api/research/items/[id]/facts/route';
import { POST as fetchText } from '@/app/api/research/items/[id]/read-page/route';
import { POST as fromButton } from '@/app/api/research/bookmarklet/route';
import { GET as ofPerson } from '@/app/api/persons/[id]/records/route';
import { withAuth } from '@/lib/auth/api-guard';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';
import { openTestFamilyDb, type TestFamilyDb } from '../../../helpers/family-db';

let t: TestFamilyDb;
beforeEach(async () => {
  t = await openTestFamilyDb();
  vi.mocked(withAuth).mockResolvedValue({ familyDb: t.db, centralDb: {}, ctx: { userId: 'u', familyId: 'f' } } as never);
  await t.person('petr', 'Пётр', 'Вербицкий');
});
afterEach(() => { t.close(); vi.clearAllMocks(); });

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const call = async (handler: Handler, body?: unknown, id = '') => {
  const res = await handler(new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};
const one = async <T>(query: ReturnType<typeof sql>) => (await t.db.all<T>(query))[0];
const count = async (table: string) => (await one<{ n: number }>(sql`SELECT count(*) AS n FROM ${sql.raw(table)}`))!.n;
const item = (id: string) => one<{ title: string; full_text: string | null; notes: string | null }>(sql`SELECT title, full_text, notes FROM research_items WHERE id = ${id}`);

const TEXT = '12 марта 1870 г. родился Иван,\n  сын Семёна Вербицкого';
const FOUND = { url: 'https://example.org/book', title: 'Метрическая книга', personId: 'petr', search: { query: '"Вербицкий" Любча', sources: ['web_search'] } };

describe('saving a record', () => {
  it('ties it to the person and logs the search once', async () => {
    const first = await call(save, FOUND);
    expect(first).toMatchObject({ status: 201, body: { created: true } });
    // The same page under another address is the same record.
    const again = await call(save, { ...FOUND, url: 'http://www.example.org/book/#p5' });
    expect(again).toEqual({ status: 200, body: { id: first.body.id, created: false } });
    await call(save, { ...FOUND, url: 'https://example.org/other', search: { ...FOUND.search, query: 'вербицкий  любча' } });
    expect([await count('research_items'), await count('research_item_persons'), await count('search_attempts')]).toEqual([2, 2, 1]);
    expect(await one(sql`SELECT query, outcome, provider_label AS label FROM search_attempts`)).toEqual({ query: '"Вербицкий" Любча', outcome: 'found', label: 'Web' });
  });

  it('adds the text to a page saved without one, and keeps other excerpts apart', async () => {
    const { body: { id } } = await call(save, { url: 'https://example.org/book' });
    expect((await item(id))!.title).toBe('example.org');
    expect((await call(save, { url: 'https://example.org/book', text: TEXT })).body).toEqual({ id, created: false });
    expect((await item(id))!.full_text).toBe(TEXT);
    expect((await call(save, { url: 'https://example.org/book', text: 'Другая запись той же книги' })).body.created).toBe(true);
    expect((await call(save, { url: 'https://example.org/book', text: TEXT })).body).toEqual({ id, created: false });
  });

  it('puts a new record into the current thread', async () => {
    await t.thread('th');
    vi.mocked(getActiveThreadIdFromCookies).mockResolvedValueOnce('th');
    const { body: { id } } = await call(save, { text: TEXT });
    expect(await one(sql`SELECT thread_id AS thread, research_item_id AS item FROM research_thread_events`)).toEqual({ thread: 'th', item: id });
  });

  it('refuses nothing, other schemes and people who left the tree, and saves nothing', async () => {
    await t.person('gone', 'Gone', 'Testov', { deleted: true });
    expect((await call(save, {})).status).toBe(400);
    expect((await call(save, { url: 'javascript:alert(1)' })).status).toBe(400);
    expect(await call(save, { ...FOUND, personId: 'gone' })).toEqual({ status: 404, body: { error: 'person_gone' } });
    expect(await count('research_items')).toBe(0);
  });

  it('keeps only the words of a page sent by the browser button', async () => {
    const { body: { id } } = await call(fromButton, {
      url: 'https://example.org/book', title: 'Любча', html: '<body><script>steal()</script><p onclick="x()">Семён <b>Вербицкий</b></p></body>',
    });
    expect(await item(id)).toMatchObject({ title: 'Любча', full_text: 'Семён Вербицкий' });
    expect((await call(fromButton, { url: 'about:blank', html: '' })).status).toBe(400);
  });
});

describe('changing a record', () => {
  let id: string;
  beforeEach(async () => { id = (await call(save, { text: TEXT })).body.id; });

  it('changes title and notes, but not a text that facts quote', async () => {
    expect((await call(change, { title: 'Новое', notes: 'Проверить' }, id)).status).toBe(200);
    expect((await call(change, { text: 'Исправлено' }, id)).status).toBe(200);
    expect(await item(id)).toEqual({ title: 'Новое', notes: 'Проверить', full_text: 'Исправлено' });
    await call(addFact, { type: 'name', value: 'Иван', quote: 'исправлено', about: { personId: 'petr' } }, id);
    expect(await call(change, { text: '' }, id)).toEqual({ status: 409, body: { error: 'text_quoted' } });
    expect((await call(change, { status: 'x' }, id)).status).toBe(400);
  });

  it('is deleted only when nothing rests on it', async () => {
    await call(addFact, { type: 'name', value: 'Иван', about: { personId: 'petr' } }, id);
    expect(await call(remove, undefined, id)).toMatchObject({ status: 409, body: { error: 'in_use', facts: 1 } });
    const other = (await call(save, { text: 'Другое' })).body.id;
    expect((await call(remove, undefined, other)).status).toBe(200);
    expect(await count('research_items')).toBe(1);
  });

  it('links and unlinks people', async () => {
    expect((await call(link, { personId: 'petr' }, id)).body.personIds).toEqual(['petr']);
    expect((await call(unlink, { personId: 'petr' }, id)).body.personIds).toEqual([]);
    expect((await call(link, { personId: 'nobody' }, id)).status).toBe(404);
    expect((await call(link, { personId: 'petr' }, 'nope')).status).toBe(404);
  });
});

describe('adding a fact', () => {
  let id: string;
  beforeEach(async () => { id = (await call(save, { text: TEXT })).body.id; });
  const fact = { type: 'birth_date', value: '12 марта 1870' };

  it('takes a quote across a line break and refuses one the source does not hold', async () => {
    expect((await call(addFact, { ...fact, quote: 'Иван, сын Семёна', about: { personId: 'petr' } }, id)).status).toBe(201);
    expect(await call(addFact, { ...fact, quote: 'родился Пётр', about: { personId: 'petr' } }, id)).toEqual({ status: 422, body: { error: 'quote_not_in_text' } });
    expect(await count('research_facts')).toBe(1);
  });

  it('starts a factsheet for a new name and goes on with it', async () => {
    const first = await call(addFact, { ...fact, about: { newName: 'Иван Вербицкий' } }, id);
    const { factsheetId } = first.body;
    expect(await one(sql`SELECT title, status FROM factsheets WHERE id = ${factsheetId}`)).toEqual({ title: 'Иван Вербицкий', status: 'draft' });
    expect((await call(addFact, { type: 'sex', value: 'M', about: { factsheetId } }, id)).body.factsheetId).toBe(factsheetId);
    expect(await one(sql`SELECT count(*) AS n FROM research_facts WHERE factsheet_id = ${factsheetId} AND research_item_id = ${id}`)).toEqual({ n: 2 });
  });

  it('refuses closed factsheets, missing people and missing records, and leaves nothing behind', async () => {
    await t.sheet('done', { status: 'promoted' });
    expect(await call(addFact, { ...fact, about: { factsheetId: 'done' } }, id)).toEqual({ status: 409, body: { error: 'factsheet_closed' } });
    expect(await call(addFact, { ...fact, about: { personId: 'nobody' } }, id)).toEqual({ status: 404, body: { error: 'person_gone' } });
    expect(await call(addFact, { ...fact, about: { newName: 'Иван' } }, 'nope')).toEqual({ status: 404, body: { error: 'record_gone' } });
    expect((await call(addFact, { ...fact, about: { newName: 'Иван', personId: 'petr' } }, id)).status).toBe(400);
    expect([await count('research_facts'), await count('factsheets')]).toEqual([0, 1]);
  });

  it('shows in the sources of the person, before records without facts', async () => {
    const plain = (await call(save, { text: 'Упоминание', personId: 'petr' })).body.id;
    await call(addFact, { ...fact, about: { personId: 'petr' } }, id);
    const { records } = (await call(ofPerson, undefined, 'petr')).body;
    expect(records.map((r: { id: string; facts: unknown[] }) => [r.id, r.facts.length])).toEqual([[id, 1], [plain, 0]]);
  });
});

describe('reading the page of a record', () => {
  const page = { url: 'https://example.org/book', title: 'Ревизская сказка', description: 'Любча, 1858', text: TEXT };

  it('saves the text once and names a record that had only an address', async () => {
    const { body: { id } } = await call(save, { url: page.url });
    vi.mocked(readPage).mockResolvedValue(page);
    expect((await call(fetchText, undefined, id)).status).toBe(200);
    expect(await item(id)).toMatchObject({ title: 'Ревизская сказка', full_text: TEXT });
    expect(await call(fetchText, undefined, id)).toEqual({ status: 409, body: { error: 'has_text' } });
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it('keeps a title somebody chose, and says why a page cannot be read', async () => {
    const { body: { id } } = await call(save, { url: page.url, title: 'Моя находка' });
    vi.mocked(readPage).mockRejectedValueOnce(new PageError('refused'));
    expect(await call(fetchText, undefined, id)).toEqual({ status: 422, body: { error: 'refused' } });
    expect((await item(id))!.full_text).toBeNull();
    vi.mocked(readPage).mockResolvedValue(page);
    await call(fetchText, undefined, id);
    expect((await item(id))!.title).toBe('Моя находка');
    expect((await call(fetchText, undefined, 'nope')).status).toBe(404);
  });
});
