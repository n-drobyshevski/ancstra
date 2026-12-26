import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acceptPersonFact } from '../../facts/conflicts';
import { countInboxItems, getInbox, listInboxItems, listPersonConflicts } from '../../inbox/queries';
import type { AIProposalItem, ConflictItem, FactsheetDraftItem, HintItem } from '../../inbox/types';
import { openTestFamilyDb, type TestFamilyDb } from '../helpers/family-db';

let t: TestFamilyDb;

beforeEach(async () => {
  t = await openTestFamilyDb();
  await t.person('ivan', 'Иван');
  await t.person('pyotr', 'Пётр');
  await t.thread('t1', 'Who was Pyotr’s father?');
});
afterEach(() => t.close());

const ids = (items: Array<{ id: string }>) => items.map((i) => i.id);

describe('relationship proposals', () => {
  it('is one item with both names, the evidence and the source', async () => {
    await t.item('i1', 'Birth register', 'https://example.org/1');
    await t.proposal('p1', 'ivan', 'pyotr', 'parent_name', { thread: 't1', item: 'i1', notes: 'Named as the father (source: i1)' });
    const [item] = (await listInboxItems(t.db)) as AIProposalItem[];
    expect(item).toMatchObject({
      id: 'ai_proposal:p1', type: 'ai_proposal', threadTitle: 'Who was Pyotr’s father?',
      proposal: {
        relation: 'parent_child', evidence: 'Named as the father',
        person1: { id: 'ivan', name: 'Иван Testov', inTree: true }, person2: { id: 'pyotr', name: 'Пётр Testov' },
        sourceTitle: 'Birth register', sourceUrl: 'https://example.org/1',
      },
    });
  });

  it('stays one item when the factsheet has several facts, and is not a factsheet item too', async () => {
    await t.proposal('p1', 'ivan', 'pyotr');
    await t.fact('extra', 'other', 'a remark', { sheet: 'p1', person: 'ivan' });
    expect(ids(await listInboxItems(t.db))).toEqual(['ai_proposal:p1']);
  });

  it('shows draft and ready ones, not decided ones', async () => {
    await t.proposal('draft', 'ivan', 'pyotr');
    await t.proposal('ready', 'ivan', 'pyotr', 'sibling_name', { status: 'ready' });
    await t.proposal('declined', 'ivan', 'pyotr', 'parent_name', { status: 'dismissed' });
    await t.proposal('accepted', 'ivan', 'pyotr', 'parent_name', { status: 'merged' });
    expect(ids(await listInboxItems(t.db))).toEqual(['ai_proposal:ready', 'ai_proposal:draft']);
  });

  it('is found from either person', async () => {
    await t.person('other');
    await t.proposal('p1', 'ivan', 'pyotr');
    for (const personId of ['ivan', 'pyotr']) expect(await listInboxItems(t.db, { personId })).toHaveLength(1);
    expect(await listInboxItems(t.db, { personId: 'other' })).toEqual([]);
  });

  it('says when a person has left the tree', async () => {
    await t.person('gone', 'Gone', 'Testov', { deleted: true });
    await t.proposal('p1', 'ivan', 'gone');
    const [item] = (await listInboxItems(t.db)) as AIProposalItem[];
    expect(item!.proposal.person2.inTree).toBe(false);
  });
});

describe('conflicts', () => {
  it('is one item per person and kind of fact, the accepted value first', async () => {
    await t.item('i1', 'Census');
    await t.fact('a', 'birth_date', '1822', { person: 'ivan', item: 'i1' });
    await t.fact('b', 'birth_date', '1820', { person: 'ivan', accepted: 1 });
    await t.fact('c', 'birth_date', '1835', { person: 'ivan' });
    const items = (await listInboxItems(t.db)) as ConflictItem[];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'conflict', personId: 'ivan', personName: 'Иван Testov', factType: 'birth_date' });
    expect(items[0]!.facts.map((f) => [f.value, f.accepted])).toEqual([['1820', true], ['1822', false], ['1835', false]]);
    expect(items[0]!.facts[1]!.sourceTitle).toBe('Census');
  });

  it('leaves out compatible values, settled conflicts and rejected values', async () => {
    await t.fact('a', 'birth_date', '1903', { person: 'ivan' });
    await t.fact('b', 'birth_date', 'abt 1903', { person: 'ivan' });
    await t.fact('c', 'death_date', '1950', { person: 'pyotr', accepted: 1 });
    await t.fact('d', 'death_date', '1960', { person: 'pyotr', accepted: 0 });
    expect(await listInboxItems(t.db)).toEqual([]);
  });

  it('does not read three proposed children as three contradicting parents', async () => {
    for (const child of ['k1', 'k2', 'k3']) {
      await t.person(child);
      await t.proposal(`p-${child}`, 'ivan', child);
    }
    expect((await countInboxItems(t.db)).byType).toEqual({ ai_proposal: 3, conflict: 0, hint: 0, factsheet_draft: 0 });
  });

  it('ignores the facts of a dismissed factsheet', async () => {
    await t.sheet('fs', { status: 'dismissed' });
    await t.fact('a', 'birth_date', '1822', { person: 'ivan', sheet: 'fs' });
    await t.fact('b', 'birth_date', '1850', { person: 'ivan' });
    expect(await listInboxItems(t.db)).toEqual([]);
  });
});

describe('hints', () => {
  it('reads the record and drops an unsafe link', async () => {
    await t.hint('h1', 'ivan', { title: 'Ivan Testov', url: 'https://example.org/r', birthDate: '1820', location: 'Minsk' });
    await t.hint('h2', 'ivan', { name: 'Ivan T.', url: 'javascript:alert(1)' });
    await t.hint('h3', 'ivan', 'not json');
    await t.hint('h4', 'ivan', {}, { status: 'accepted' });
    const items = (await listInboxItems(t.db)) as HintItem[];
    expect(items.map((i) => [i.recordTitle, i.recordUrl])).toEqual([
      ['ext-h3', null], ['Ivan T.', null], ['Ivan Testov', 'https://example.org/r'],
    ]);
    expect(items[2]).toMatchObject({ birthDate: '1820', place: 'Minsk', personName: 'Иван Testov' });
  });
});

describe('factsheets', () => {
  it('counts facts and open conflicts, and includes family factsheets that are not proposals', async () => {
    await t.sheet('fs', { title: 'Анна', status: 'draft', thread: 't1' });
    await t.fact('a', 'birth_date', '1822', { sheet: 'fs' });
    await t.fact('b', 'birth_date', '1850', { sheet: 'fs' });
    await t.sheet('household', { type: 'family_unit' });
    await t.sheet('done', { status: 'promoted' });
    const items = (await listInboxItems(t.db)) as FactsheetDraftItem[];
    expect(items.map((i) => [i.entityId, i.factsheetStatus, i.factCount, i.conflictCount])).toEqual([
      ['household', 'ready', 0, 0], ['fs', 'draft', 2, 1],
    ]);
  });

  it('is found through a person its facts are about', async () => {
    await t.sheet('fs');
    await t.fact('a', 'birth_date', '1822', { sheet: 'fs', person: 'ivan' });
    await t.sheet('unrelated');
    expect(ids(await listInboxItems(t.db, { personId: 'ivan' }))).toEqual(['factsheet_draft:fs']);
  });
});

describe('filters and pages', () => {
  beforeEach(async () => {
    await t.sheet('fs1', { thread: 't1' });
    await t.sheet('fs2');
    await t.proposal('p1', 'ivan', 'pyotr', 'parent_name', { thread: 't1' });
    await t.hint('h1', 'ivan', { title: 'x' });
  });

  it('is newest first, and a page says whether more follows', async () => {
    const first = await getInbox(t.db, { limit: 2 });
    expect(ids(first.items)).toEqual(['hint:h1', 'ai_proposal:p1']);
    expect(first.hasMore).toBe(true);
    const second = await getInbox(t.db, { limit: 2, offset: 2 });
    expect(ids(second.items)).toEqual(['factsheet_draft:fs2', 'factsheet_draft:fs1']);
    expect(second.hasMore).toBe(false);
  });

  it('filters by kind but still counts every kind', async () => {
    const r = await getInbox(t.db, { type: ['hint', 'ai_proposal'] });
    expect(ids(r.items)).toEqual(['hint:h1', 'ai_proposal:p1']);
    expect(r.counts).toEqual({ total: 4, byType: { ai_proposal: 1, conflict: 0, hint: 1, factsheet_draft: 2 } });
  });

  it('filters by thread, or by having none', async () => {
    expect(ids(await listInboxItems(t.db, { threadId: 't1' }))).toEqual(['ai_proposal:p1', 'factsheet_draft:fs1']);
    expect(ids(await listInboxItems(t.db, { threadId: 'untriaged' }))).toEqual(['hint:h1', 'factsheet_draft:fs2']);
    expect((await countInboxItems(t.db, { threadId: 't1' })).total).toBe(2);
  });
});

describe('settling a conflict about a person', () => {
  beforeEach(async () => {
    await t.fact('a', 'birth_date', '1820', { person: 'ivan' });
    await t.fact('b', 'birth_date', '1822', { person: 'ivan' });
    await t.fact('home', 'residence', 'Minsk', { person: 'ivan' });
  });

  it('keeps one value and drops the item', async () => {
    expect((await listPersonConflicts(t.db, 'ivan')).map((c) => c.facts.map((f) => f.id).sort())).toEqual([['a', 'b']]);
    expect(await acceptPersonFact(t.db, 'b', ['a'])).toEqual({ personId: 'ivan' });
    expect(await listPersonConflicts(t.db, 'ivan')).toEqual([]);
  });

  it('refuses facts of another kind, unknown facts, and a choice with nothing to reject', async () => {
    for (const rejected of [['home'], ['nope'], []]) {
      await expect(acceptPersonFact(t.db, 'a', rejected)).rejects.toThrow('one kind about one person');
    }
  });
});
