/**
 * save_family_group: a source, several people (factsheets), their facts and
 * the links between them, written in one transaction in the research layer.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { refreshSummary } from '@ancstra/db';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool } from './harness';

const SURNAME = 'Zzlivingtestova';
const mcp = setupMcpFamily({
  familyName: 'Testovs',
  tmpPrefix: 'ancstra-mcp-group-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-living', given: 'Ivan', surname: SURNAME, living: true, birth: '1960', birthPlace: 'Testovo' });
    await refreshSummary(db, 'p-living');
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

const SOURCE = {
  title: 'Testovo revision list 1850, household 12',
  url: 'https://archive.example.test/testovo/1850/12',
  excerpt: 'Household 12: Petr Testov 40, wife Anna 36, son Ivan 12, daughter Maria 8.',
  locator: 'household 12',
};
const fact = (type: string, value: string, confidence = 'medium') => ({ type, value, confidence });
const PEOPLE = [
  { ref: 'father', title: 'Petr Testov (b. abt 1810)', facts: [fact('given_name', 'Petr'), fact('surname', 'Testov'), fact('sex', 'M'), fact('birth_date', 'abt 1810', 'medium')] },
  { ref: 'mother', title: 'Anna Testova (b. abt 1814)', facts: [fact('given_name', 'Anna'), fact('surname', 'Testova'), fact('sex', 'F')] },
  { ref: 'son', title: 'Ivan Testov (b. abt 1838)', facts: [fact('given_name', 'Ivan'), fact('surname', 'Testov'), fact('sex', 'M')] },
  { ref: 'daughter', title: 'Maria Testova (b. abt 1842)', facts: [fact('given_name', 'Maria'), fact('surname', 'Testova'), fact('sex', 'F')] },
];
const LINKS = [
  { from_ref: 'father', to_ref: 'son', type: 'parent_child', confidence: 'high' },
  { from_ref: 'mother', to_ref: 'son', type: 'parent_child', confidence: 'high' },
  { from_ref: 'father', to_ref: 'daughter', type: 'parent_child', confidence: 'high' },
  { from_ref: 'mother', to_ref: 'daughter', type: 'parent_child', confidence: 'high' },
  { from_ref: 'father', to_ref: 'mother', type: 'spouse', confidence: 'high' },
  { from_ref: 'son', to_ref: 'daughter', type: 'sibling', confidence: 'medium' },
];
const base = () => ({ source: { ...SOURCE }, people: PEOPLE, links: LINKS });

async function counts() {
  const one = async (table: string) =>
    (await mcp.familyDb.all<{ n: number }>(sql.raw(`SELECT COUNT(*) AS n FROM ${table}`)))[0].n;
  return {
    items: await one('research_items'),
    sheets: await one('factsheets'),
    facts: await one('research_facts'),
    links: await one('factsheet_links'),
    idem: await one('mcp_idempotency'),
  };
}

afterEach(async () => {
  await mcp.familyDb.run(sql`DROP TRIGGER IF EXISTS boom`);
  for (const t of ['research_thread_events', 'research_threads', 'research_facts', 'factsheet_links', 'factsheets', 'research_items', 'mcp_idempotency']) {
    await mcp.familyDb.run(sql.raw(`DELETE FROM ${t}`));
  }
});

describe('save_family_group', () => {
  it('saves source, people, facts and links; facts cite the source', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'save_family_group', base());
    expect(res.isError).toBe(false);
    expect(res.data.sourceStatus).toBe('created');
    expect(res.data.people.map((p: any) => p.ref)).toEqual(['father', 'mother', 'son', 'daughter']);
    expect(res.data.people[0].factIds).toHaveLength(4);
    expect(await counts()).toEqual({ items: 1, sheets: 4, facts: 13, links: 6, idem: 0 });

    const id = Object.fromEntries(res.data.people.map((p: any) => [p.ref, p.factsheetId]));
    const sheets = await mcp.familyDb.all<{ id: string; title: string; status: string }>(sql`SELECT id, title, status FROM factsheets`);
    expect(sheets.find((s) => s.id === id.son)).toMatchObject({ title: 'Ivan Testov (b. abt 1838)', status: 'draft' });

    const facts = await mcp.familyDb.all<{ id: string; factsheet_id: string; research_item_id: string; fact_value: string }>(
      sql`SELECT id, factsheet_id, research_item_id, fact_value FROM research_facts`,
    );
    expect(new Set(facts.map((f) => f.research_item_id))).toEqual(new Set([res.data.sourceId]));
    const sonFacts = facts.filter((f) => f.factsheet_id === id.son).map((f) => f.id).sort();
    expect(sonFacts).toEqual([...res.data.people[2].factIds].sort());

    const links = await mcp.familyDb.all<{ id: string; from_factsheet_id: string; to_factsheet_id: string; relationship_type: string }>(
      sql`SELECT id, from_factsheet_id, to_factsheet_id, relationship_type FROM factsheet_links`,
    );
    const first = res.data.links[0];
    expect(first).toMatchObject({ from_ref: 'father', to_ref: 'son' });
    expect(links.find((l) => l.id === first.linkId)).toMatchObject({
      from_factsheet_id: id.father, to_factsheet_id: id.son, relationship_type: 'parent_child',
    });
  });

  it('returns every validation error at once and writes nothing', async () => {
    const token = await seedToken();
    const before = await counts();
    const people = [
      ...PEOPLE,
      { ref: 'son', title: 'Another Ivan', facts: [fact('given_name', 'Ivan')] }, // people[4]: duplicate ref
      { ref: 'a', title: 'Person A', facts: [fact('sex', 'X')] }, // people[5]: bad sex
      { ref: 'b', title: 'Person B', facts: [fact('given_name', 'B')] },
      { ref: 'c', title: 'Person C', facts: [fact('given_name', 'C')] },
    ];
    const links = [
      { from_ref: 'father', to_ref: 'ghost', type: 'spouse', confidence: 'high' }, // links[0]: unknown ref
      { from_ref: 'mother', to_ref: 'mother', type: 'parent_child', confidence: 'high' }, // links[1]: own parent
      { from_ref: 'a', to_ref: 'b', type: 'parent_child', confidence: 'high' },
      { from_ref: 'b', to_ref: 'c', type: 'parent_child', confidence: 'high' },
      { from_ref: 'c', to_ref: 'a', type: 'parent_child', confidence: 'high' }, // links[4]: closes a 3-cycle
      { from_ref: 'father', to_ref: 'son', type: 'sibling', confidence: 'low' },
      { from_ref: 'son', to_ref: 'father', type: 'sibling', confidence: 'low' }, // links[6]: duplicate
    ];
    const res = await callTool(token, 'save_family_group', { source: SOURCE, people, links });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('people[4].ref');
    expect(res.text).toMatch(/duplicate/i);
    expect(res.text).toContain('people[5].facts[0].value');
    expect(res.text).toContain('links[0]');
    expect(res.text).toMatch(/unknown ref "ghost"/);
    expect(res.text).toContain('links[1]');
    expect(res.text).toMatch(/own parent/);
    expect(res.text).toMatch(/cycle/i);
    expect(res.text).toContain('links[6]');
    expect(await counts()).toEqual(before);
  });

  it('writes nothing, not even the source or the idempotency row, when a later insert fails', async () => {
    const token = await seedToken();
    await mcp.familyDb.run(sql`CREATE TRIGGER boom BEFORE INSERT ON factsheet_links BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    const before = await counts();
    const res = await callTool(token, 'save_family_group', { ...base(), idempotency_key: 'k-atomic' });
    expect(res.isError).toBe(true);
    expect(await counts()).toEqual(before);
  });

  it('reuses a source saved earlier, by id and by exact repeat', async () => {
    const token = await seedToken();
    const saved = await callTool(token, 'save_source', SOURCE);
    const byId = await callTool(token, 'save_family_group', { ...base(), source: { id: saved.data.sourceId } });
    expect(byId.isError).toBe(false);
    expect(byId.data.sourceId).toBe(saved.data.sourceId);
    const repeat = await callTool(token, 'save_family_group', base());
    expect(repeat.data.sourceId).toBe(saved.data.sourceId);
    expect(repeat.data.sourceStatus).toBe('exists');
    expect((await counts()).items).toBe(1);

    const unknown = await callTool(token, 'save_family_group', { ...base(), source: { id: 'nope' } });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('source.id');
  });

  it('with an idempotency key, the same input replays the stored response and writes nothing', async () => {
    const token = await seedToken();
    const first = await callTool(token, 'save_family_group', { ...base(), idempotency_key: 'k-1' });
    const after = await counts();
    expect(after.idem).toBe(1);
    const second = await callTool(token, 'save_family_group', { ...base(), idempotency_key: 'k-1' });
    expect(second.isError).toBe(false);
    expect(second.data).toEqual(first.data);
    expect(await counts()).toEqual(after);
  });

  it('the same key with different input is an error', async () => {
    const token = await seedToken();
    await callTool(token, 'save_family_group', { ...base(), idempotency_key: 'k-2' });
    const before = await counts();
    const other = await callTool(token, 'save_family_group', { ...base(), people: PEOPLE.slice(0, 2), links: [], idempotency_key: 'k-2' });
    expect(other.isError).toBe(true);
    expect(other.text).toMatch(/idempotency_key.*different input/i);
    expect(await counts()).toEqual(before);
  });

  it('ignores and deletes an expired key', async () => {
    const token = await seedToken();
    await callTool(token, 'save_family_group', { ...base(), idempotency_key: 'k-old' });
    const old = new Date(Date.now() - 8 * 86_400_000).toISOString();
    await mcp.familyDb.run(sql`UPDATE mcp_idempotency SET created_at = ${old}`);
    const again = await callTool(token, 'save_family_group', { ...base(), people: PEOPLE.slice(0, 2), links: [], idempotency_key: 'k-old' });
    expect(again.isError).toBe(false);
    expect((await counts()).idem).toBe(1);
  });

  it('without a key, a repeat creates a second set', async () => {
    const token = await seedToken();
    await callTool(token, 'save_family_group', base());
    await callTool(token, 'save_family_group', base());
    expect(await counts()).toMatchObject({ items: 1, sheets: 8, facts: 26, links: 12, idem: 0 });
  });

  it('shows a living look-alike as an id and score only', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'save_family_group', {
      source: SOURCE,
      people: [{ ref: 'x', title: 'Ivan b. 1960', facts: [fact('name', 'Ivan', 'low'), fact('birth_date', '1960', 'low')] }],
    });
    expect(res.isError).toBe(false);
    expect(res.text).not.toContain(SURNAME);
    const match = res.data.lookAlikes.find((l: any) => l.ref === 'x').matches.find((m: any) => m.personId === 'p-living');
    expect(match).toMatchObject({ living: true });
    expect(match.surname).toBeUndefined();
    expect(match.givenName).toBeUndefined();
    expect(typeof match.score).toBe('number');
  });

  it('reports conflicts per person, logs one event on the thread and attaches the factsheets', async () => {
    const token = await seedToken();
    const thread = await callTool(token, 'start_thread', { title: 'Who were the Testovs of Testovo?' });
    const res = await callTool(token, 'save_family_group', {
      source: SOURCE,
      thread_id: thread.data.threadId,
      people: [{ ref: 'p', title: 'Petr Testov', facts: [fact('birth_date', '1810'), fact('birth_date', '1830')] }],
    });
    expect(res.data.conflicts.map((c: any) => c.ref)).toEqual(['p']);
    expect(res.data.conflicts[0].type).toBe('birth_date');
    const events = await mcp.familyDb.all<{ event_type: string }>(sql`SELECT event_type FROM research_thread_events WHERE thread_id = ${thread.data.threadId}`);
    expect(events.filter((e) => e.event_type !== 'thread_started')).toHaveLength(1);
    const [sheet] = await mcp.familyDb.all<{ created_thread_id: string }>(sql`SELECT created_thread_id FROM factsheets`);
    expect(sheet.created_thread_id).toBe(thread.data.threadId);
  });

  it('refuses a missing thread without writing', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'save_family_group', { ...base(), thread_id: 'no-such-thread' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('thread_id');
    expect((await counts()).sheets).toBe(0);
  });
});
