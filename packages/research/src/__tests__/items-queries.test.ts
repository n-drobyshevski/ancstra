import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { openTestFamilyDb, type TestFamilyDb } from './helpers/family-db';
import {
  createResearchItem,
  getResearchItem,
  listResearchItems,
  updateResearchItemNotes,
  tagPersonToItem,
  untagPersonFromItem,
  deleteResearchItem,
  ResearchItemInUseError,
} from '../items/queries';
import { countRecords, getRecordView, listRecordEntries } from '../items/view';

let t: TestFamilyDb;
let db: TestFamilyDb['db'];

beforeEach(async () => {
  t = await openTestFamilyDb();
  db = t.db;
  await t.person('person-1');
  await t.person('person-2');
});

afterEach(() => t.close());

describe('Research Items CRUD queries', () => {
  it('creates a research item', async () => {
    const result = await createResearchItem(db, {
      title: 'Census Record 1850',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });

    expect(result.id).toBeDefined();
    expect(result.title).toBe('Census Record 1850');
    expect(result.status).toBe('collected');
    expect(result.createdAt).toBeDefined();
  });

  it('gets a research item by id with personIds', async () => {
    const created = await createResearchItem(db, {
      title: 'Birth Certificate',
      discoveryMethod: 'paste_url',
      url: 'https://example.com/record',
      createdBy: 'test-user-1',
    });

    await tagPersonToItem(db, created.id, 'person-1');
    await tagPersonToItem(db, created.id, 'person-2');

    const item = await getResearchItem(db, created.id);
    expect(item).toBeDefined();
    expect(item!.title).toBe('Birth Certificate');
    expect(item!.url).toBe('https://example.com/record');
    expect(item!.personIds).toHaveLength(2);
    expect(item!.personIds).toContain('person-1');
    expect(item!.personIds).toContain('person-2');
  });

  it('returns null for nonexistent research item', async () => {
    const item = await getResearchItem(db, 'nonexistent');
    expect(item).toBeNull();
  });

  it('lists research items filtered by personId', async () => {
    const item1 = await createResearchItem(db, {
      title: 'Item for Person 1',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });
    const item2 = await createResearchItem(db, {
      title: 'Item for Person 2',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });
    await tagPersonToItem(db, item1.id, 'person-1');
    await tagPersonToItem(db, item2.id, 'person-2');

    const person1Items = await listResearchItems(db, { personId: 'person-1' });
    expect(person1Items).toHaveLength(1);
    expect(person1Items[0].title).toBe('Item for Person 1');
  });

  it('lists items ordered by createdAt desc', async () => {
    await createResearchItem(db, {
      title: 'First',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });
    // ms-resolution createdAt collides on fast CI; force a tick gap.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await createResearchItem(db, {
      title: 'Second',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });

    const items = await listResearchItems(db);
    // Most recent first
    expect(items[0].title).toBe('Second');
    expect(items[1].title).toBe('First');
  });

  it('updates notes', async () => {
    const created = await createResearchItem(db, {
      title: 'With Notes',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });

    await updateResearchItemNotes(db, created.id, 'Important finding');

    const item = await getResearchItem(db, created.id);
    expect(item!.notes).toBe('Important finding');
  });

  it('tags and untags persons', async () => {
    const created = await createResearchItem(db, {
      title: 'Tagging Test',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });

    await tagPersonToItem(db, created.id, 'person-1');
    let item = await getResearchItem(db, created.id);
    expect(item!.personIds).toHaveLength(1);
    expect(item!.personIds).toContain('person-1');

    await tagPersonToItem(db, created.id, 'person-2');
    item = await getResearchItem(db, created.id);
    expect(item!.personIds).toHaveLength(2);

    await untagPersonFromItem(db, created.id, 'person-1');
    item = await getResearchItem(db, created.id);
    expect(item!.personIds).toHaveLength(1);
    expect(item!.personIds).toContain('person-2');
  });

  it('deletes an item', async () => {
    const created = await createResearchItem(db, {
      title: 'To Delete',
      discoveryMethod: 'search',
      createdBy: 'test-user-1',
    });

    await tagPersonToItem(db, created.id, 'person-1');

    await deleteResearchItem(db, created.id);

    const item = await getResearchItem(db, created.id);
    expect(item).toBeNull();
  });

  it('keeps an item that facts or other items rest on', async () => {
    await t.item('used');
    await t.item('original');
    await t.item('copy');
    await t.fact('f', 'surname', 'Holm', { item: 'used', person: 'person-1' });
    await db.run(sql`UPDATE research_items SET derived_from_item_id = 'original' WHERE id = 'copy'`);
    await expect(deleteResearchItem(db, 'used')).rejects.toBeInstanceOf(ResearchItemInUseError);
    await expect(deleteResearchItem(db, 'original')).rejects.toBeInstanceOf(ResearchItemInUseError);
    expect(await getResearchItem(db, 'used')).not.toBeNull();
    await deleteResearchItem(db, 'copy');
    await deleteResearchItem(db, 'original');
    expect(await getResearchItem(db, 'original')).toBeNull();
  });
});

const logSearch = (id: string, person: string, item: string) => db.run(sql`
  INSERT INTO search_attempts (id, person_id, research_item_id, provider_kind, searched_at, outcome, created_by, created_at, updated_at)
  VALUES (${id}, ${person}, ${item}, 'web_search', 0, 'found', 'u', 0, 0)`);

describe('who a record is about', () => {
  beforeEach(async () => {
    for (const id of ['by-hand', 'by-fact', 'by-sheet', 'by-search', 'nobody']) await t.item(id);
    await tagPersonToItem(db, 'by-hand', 'person-1');
    await t.fact('f1', 'birth_date', '1862', { item: 'by-fact', person: 'person-1' });
    await t.sheet('s1', { status: 'promoted' });
    await db.run(sql`UPDATE factsheets SET promoted_person_id = 'person-1' WHERE id = 's1'`);
    await t.fact('f2', 'surname', 'Holm', { item: 'by-sheet', sheet: 's1' });
    await logSearch('a1', 'person-1', 'by-search');
  });

  it('counts links made by hand, facts, factsheets in the tree and searches', async () => {
    const items = await listResearchItems(db, { personId: 'person-1' });
    expect(items.map((i) => i.id).sort()).toEqual(['by-fact', 'by-hand', 'by-search', 'by-sheet']);
    for (const i of items) expect(i.personIds).toEqual(['person-1']);
    expect((await getResearchItem(db, 'by-sheet'))!.personIds).toEqual(['person-1']);
  });

  it('lists each person once and leaves out people deleted from the tree', async () => {
    await tagPersonToItem(db, 'by-fact', 'person-1');
    await tagPersonToItem(db, 'by-fact', 'person-1');
    await t.person('gone', 'Gone', 'Testov', { deleted: true });
    await tagPersonToItem(db, 'by-fact', 'gone');
    expect((await getResearchItem(db, 'by-fact'))!.personIds).toEqual(['person-1']);
  });

  it('counts and filters records without facts and without people', async () => {
    expect(await countRecords(db)).toEqual({ all: 5, noFacts: 3, noPeople: 1 });
    const { entries } = await listRecordEntries(db, { missing: 'people', limit: 10 });
    expect(entries.map((e) => e.id)).toEqual(['nobody']);
    expect((await listRecordEntries(db, { missing: 'facts', limit: 10 })).entries).toHaveLength(3);
  });

  it('pages the list, with names and the number of facts', async () => {
    const first = await listRecordEntries(db, { limit: 2 });
    expect(first.more).toBe(true);
    const all = await listRecordEntries(db, { limit: 5 });
    expect(all.more).toBe(false);
    expect(all.entries.find((e) => e.id === 'by-fact')).toMatchObject({ factCount: 1, people: [{ id: 'person-1', name: 'person-1 Testov' }] });
  });
});

describe('text search', () => {
  it('ignores case in Cyrillic too', async () => {
    await t.item('i1', 'Вербицкие, метрическая книга');
    await t.item('i2', 'Holm family bible');
    for (const q of ['вербицкие', 'ВЕРБИЦКИЕ', 'Вербицкие']) {
      expect((await listResearchItems(db, { q })).map((i) => i.id)).toEqual(['i1']);
    }
    expect((await listResearchItems(db, { q: 'HOLM' })).map((i) => i.id)).toEqual(['i2']);
  });
});

describe('getRecordView', () => {
  it('groups facts by whom they are about and names relatives instead of showing ids', async () => {
    await t.item('i1', 'Parish book', 'https://example.test/book');
    await t.item('i2', 'Parish book, next entry', 'https://example.test/book');
    await t.sheet('s1', { title: 'Anna Holm' });
    await t.fact('f1', 'given_name', 'Anna', { item: 'i1', sheet: 's1' });
    await t.fact('f2', 'birth_date', '1862', { item: 'i1', sheet: 's1', accepted: 0 });
    await t.proposal('p1', 'person-1', 'person-2', 'parent_name', { item: 'i1' });
    await t.thread('t1', 'Who was Anna?');
    await db.run(sql`UPDATE research_threads SET seed_research_item_id = 'i1' WHERE id = 't1'`);

    const view = (await getRecordView(db, 'i1'))!;
    expect(view.groups.map((g) => [g.factsheet?.title, g.person?.id ?? null, g.facts.length])).toEqual([
      ['Anna Holm', null, 2],
      ['person-1 <-> person-2', 'person-1', 1],
    ]);
    expect(view.groups[0]!.facts[1]).toMatchObject({ accepted: false, relative: null });
    expect(view.groups[1]!.facts[0]!.relative).toMatchObject({ id: 'person-2', name: 'person-2 Testov' });
    expect(view.people).toMatchObject([{ id: 'person-1', linked: false }]);
    expect(view.samePage.map((i) => i.id)).toEqual(['i2']);
    expect(view.threads).toEqual([{ id: 't1', title: 'Who was Anna?' }]);
    expect(view.usedBy).toBe(3);
  });

  it('does not offer an address that is not a web page, and says who was linked by hand', async () => {
    await t.item('i1', 'x', 'javascript:alert(1)');
    await tagPersonToItem(db, 'i1', 'person-2');
    expect(await getRecordView(db, 'i1')).toMatchObject({ url: null, people: [{ id: 'person-2', linked: true }], groups: [], usedBy: 0 });
    expect(await getRecordView(db, 'missing')).toBeNull();
  });
});
