/** get_research_brief: one call that orients a research session about a person, thread or factsheet. */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { refreshSummary } from '@ancstra/db';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool, NOW } from './harness';

const LIVING_SURNAME = 'Zzlivingbrief';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-brief-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850', birthPlace: 'Minsk Governorate', death: '1920' });
    await insertPerson(db, { id: 'p-piotr', given: 'Piotr', surname: 'Exampleson', birth: '1820', death: '1890' });
    await insertPerson(db, { id: 'p-child', given: 'Ivan', surname: LIVING_SURNAME, living: true, birth: '1990' });
    await insertPerson(db, { id: 'p-pl', given: 'Jan', surname: 'Przykladowski', birth: '1850', birthPlace: 'Poznań, Prussia', death: '1910' });
    await insertPerson(db, { id: 'p-pl-late', given: 'Adam', surname: 'Przykladowski', birth: '1950', birthPlace: 'Poznań, Poland', death: '2010' });
    await insertPerson(db, { id: 'p-nowhere', given: 'Nils', surname: 'Nowhereson', birth: '1800', death: '1860' });
    await db.run(sql`INSERT INTO families (id, partner1_id, relationship_type, created_at, updated_at) VALUES ('fam-p', 'p-piotr', 'married', ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('ch-k', 'fam-p', 'p-karl', ${NOW})`);
    await db.run(sql`INSERT INTO families (id, partner1_id, relationship_type, created_at, updated_at) VALUES ('fam-k', 'p-karl', 'married', ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('ch-c', 'fam-k', 'p-child', ${NOW})`);
    // The birth is cited; the death is not.
    await db.run(sql`INSERT INTO sources (id, title, created_at, updated_at) VALUES ('src-1', 'Parish register of Testville, 1850', ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO source_citations (id, source_id, event_id, person_id, created_at) VALUES ('cit-1', 'src-1', 'b-p-karl', 'p-karl', ${NOW})`);
    for (const id of ['p-karl', 'p-piotr', 'p-child', 'p-pl', 'p-pl-late', 'p-nowhere']) await refreshSummary(db, id);
  },
  beforeEachTest: async ({ familyDb }) => {
    for (const t of ['research_thread_events', 'search_attempts', 'research_facts', 'factsheet_links', 'research_item_persons', 'factsheets', 'research_items', 'research_threads', 'match_candidates']) {
      await familyDb.run(sql.raw(`DELETE FROM ${t}`));
    }
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

async function source(token: string, over: { url?: string; personIds?: string[]; title?: string } = {}) {
  const res = await callTool(token, 'save_source', {
    title: over.title ?? 'Revision list, Testville',
    url: over.url ?? `https://example.org/records/${Math.random().toString(36).slice(2)}`,
    excerpt: 'Karl, son of Piotr Exampleson, aged 3.',
    person_ids: over.personIds ?? ['p-karl'],
  });
  expect(res.isError).toBe(false);
  return res.data.sourceId as string;
}

async function seedResearch(token: string) {
  const thread = await callTool(token, 'start_thread', { title: 'Where was Karl born?', person_id: 'p-karl' });
  const src = await source(token);
  const facts = await callTool(token, 'add_facts', {
    source_id: src,
    facts: [
      { type: 'birth_date', value: '1850', confidence: 'medium', person_id: 'p-karl' },
      { type: 'birth_date', value: '1860', confidence: 'low', person_id: 'p-karl' },
      { type: 'occupation', value: 'miller', confidence: 'medium', person_id: 'p-karl' },
    ],
  });
  const sheet = await callTool(token, 'build_factsheet', { title: 'Karl, miller', fact_ids: facts.data.factIds });
  return { threadId: thread.data.threadId as string, sheetId: sheet.data.factsheetId as string, sourceId: src, factIds: facts.data.factIds as string[] };
}

describe('get_research_brief', () => {
  it('describes one person: subject, known, relatives, gaps, open work, searched, not searched', async () => {
    const token = await seedToken();
    const { threadId, sheetId, sourceId } = await seedResearch(token);
    await callTool(token, 'log_search', { person_id: 'p-karl', searches: [{ source: 'archive', source_label: 'jankaby.com', query: 'Exampleson Karl', outcome: 'negative', notes: 'No entry for 1850.', searched_at: '2025-03-01' }] });
    await callTool(token, 'log_search', { person_id: 'p-karl', searches: [{ source: 'familysearch', query: 'Karl Exampleson 1850', outcome: 'found', searched_at: '2025-04-01' }] });
    // A saved page from a host the catalogue also lists.
    await source(token, { url: 'https://db.zhnivo.com/by/nobility/?q=Exampleson' });

    const res = await callTool(token, 'get_research_brief', { person_id: 'p-karl' });
    expect(res.isError).toBe(false);
    const b = res.data;

    expect(b.subject).toMatchObject({ id: 'p-karl', name: 'Karl Exampleson', sex: 'M' });
    expect(b.subject.birth).toContain('1850');
    expect(b.subject.death).toContain('1920');

    const birth = b.known.events.find((e: { type: string }) => e.type === 'birth');
    expect(birth.sources).toEqual([{ id: 'src-1', title: 'Parish register of Testville, 1850', citationId: 'cit-1' }]);
    expect(birth.unsourced).toBeUndefined();
    const death = b.known.events.find((e: { type: string }) => e.type === 'death');
    expect(death.unsourced).toBe(true);
    expect(death.sources).toEqual([]);
    expect(b.known.facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'occupation', value: 'miller', confidence: 'medium', sourceId }),
    ]));

    const rels = Object.fromEntries(b.relatives.map((r: { id: string }) => [r.id, r]));
    expect(rels['p-piotr']).toMatchObject({ relationship: 'parent', name: 'Piotr Exampleson' });
    expect(rels['p-child']).toEqual({ id: 'p-child', relationship: 'child', living: true });

    expect(Array.isArray(b.gaps)).toBe(true);
    expect(b.gaps.every((g: { personId: string }) => g.personId !== 'p-child')).toBe(true);

    expect(b.open_work.threads).toEqual([expect.objectContaining({ id: threadId, status: 'active' })]);
    expect(b.open_work.factsheets).toEqual([expect.objectContaining({ id: sheetId, title: 'Karl, miller', status: 'draft' })]);
    expect(b.open_work.conflicts).toEqual([
      expect.objectContaining({ factsheetId: sheetId, type: 'birth_date', values: expect.arrayContaining(['1850', '1860']) }),
    ]);

    expect(b.searched.map((s: { outcome: string }) => s.outcome)).toEqual(['found', 'negative']); // newest first
    expect(b.searched[1]).toMatchObject({ source: 'archive (jankaby.com)', query: 'Exampleson Karl' });
    expect(b.searched[1].date).toContain('2025-03-01');

    const ns = b.not_searched as Array<{ id: string; name: string; region: string; why: string }>;
    const ids = ns.map((e) => e.id);
    expect(ids).toContain('niab');
    expect(ns.find((e) => e.id === 'niab')).toMatchObject({ region: 'by-lt', why: 'region match' });
    expect(ids).not.toContain('janka'); // host in the search-log label
    expect(ids).not.toContain('familysearch'); // provider kind in the log
    expect(ids).not.toContain('zhnivo-nobility'); // host of a saved source
    expect(ids).not.toContain('zhnivo-db');
    expect(ids).not.toContain('poznan-project'); // wrong region
    expect(ns.length).toBeLessThanOrEqual(15);
    expect(JSON.stringify(ns)).not.toContain('http');

    expect(res.text).not.toContain(LIVING_SURNAME);
    expect(res.text.length).toBeLessThanOrEqual(12_000);
    // Only the 15-entry cap on not_searched shows up; nothing was cut for size.
    expect((b.truncated ?? []).map((t: { section: string }) => t.section)).toEqual(['not_searched']);
    expect(b.counts.not_searched).toBeGreaterThan(15);
  });

  it('matches the period of a catalogue entry that states one', async () => {
    const token = await seedToken();
    const inside = await callTool(token, 'get_research_brief', { person_id: 'p-pl' });
    expect(inside.data.not_searched.find((e: { id: string }) => e.id === 'poznan-project')).toMatchObject({ region: 'pl', why: 'region and period match' });
    expect(inside.data.not_searched.find((e: { id: string }) => e.id === 'szukajwarchiwach')).toMatchObject({ why: 'region match' });
    const outside = await callTool(token, 'get_research_brief', { person_id: 'p-pl-late' });
    expect(outside.data.not_searched.map((e: { id: string }) => e.id)).not.toContain('poznan-project');
    expect(outside.data.not_searched.map((e: { id: string }) => e.id)).toContain('szukajwarchiwach');
  });

  it('falls back to global entries when no place gives a region', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'get_research_brief', { person_id: 'p-nowhere' });
    const regions = new Set(res.data.not_searched.map((e: { region: string }) => e.region));
    expect([...regions]).toEqual(['global']);
  });

  it('resolves a thread to its seed person and includes the thread as open work', async () => {
    const token = await seedToken();
    const thread = await callTool(token, 'start_thread', { title: 'Origins of Piotr', person_id: 'p-piotr' });
    await callTool(token, 'update_thread', { thread_id: thread.data.threadId, status: 'paused', reason: 'Waiting for an archive reply.' });
    const res = await callTool(token, 'get_research_brief', { thread_id: thread.data.threadId });
    expect(res.isError).toBe(false);
    expect(res.data.subject.id).toBe('p-piotr');
    expect(res.data.open_work.threads).toEqual([expect.objectContaining({ id: thread.data.threadId, status: 'paused' })]);
  });

  it('briefs an unpromoted factsheet on its own, without person sections', async () => {
    const token = await seedToken();
    const src = await source(token);
    const facts = await callTool(token, 'add_facts', {
      source_id: src,
      facts: [
        { type: 'name', value: 'Anton /Sampleman/', confidence: 'medium' },
        { type: 'birth_date', value: '1801', confidence: 'medium' },
        { type: 'birth_date', value: '1809', confidence: 'low' },
      ],
    });
    const sheet = await callTool(token, 'build_factsheet', { title: 'Anton Sampleman', fact_ids: facts.data.factIds });
    const res = await callTool(token, 'get_research_brief', { factsheet_id: sheet.data.factsheetId });
    expect(res.isError).toBe(false);
    const b = res.data;
    expect(b.subject).toMatchObject({ id: sheet.data.factsheetId, kind: 'factsheet', title: 'Anton Sampleman', status: 'draft' });
    expect(b.known.facts).toHaveLength(3);
    expect(b.open_work.conflicts).toEqual([expect.objectContaining({ factsheetId: sheet.data.factsheetId, type: 'birth_date' })]);
    expect(b.relatives).toBeUndefined();
    expect(b.gaps).toBeUndefined();
    expect(b.searched).toBeUndefined();
    expect(b.not_searched).toBeUndefined();
    expect(b.note).toEqual(expect.stringContaining('not promoted'));
  });

  it('briefs the promoted person of a promoted factsheet', async () => {
    const token = await seedToken();
    await mcp.familyDb.run(sql`INSERT INTO factsheets (id, title, entity_type, status, promoted_person_id, created_by, created_at, updated_at) VALUES ('fs-done', 'Karl', 'person', 'promoted', 'p-karl', 'u-alice', ${NOW}, ${NOW})`);
    const res = await callTool(token, 'get_research_brief', { factsheet_id: 'fs-done' });
    expect(res.data.subject.id).toBe('p-karl');
  });

  it('lists what is open in the whole family when no id is given', async () => {
    const token = await seedToken();
    const { threadId, sheetId, sourceId } = await seedResearch(token);
    const paused = await callTool(token, 'start_thread', { title: 'Which parish covers Testville?' });
    await callTool(token, 'update_thread', { thread_id: paused.data.threadId, status: 'paused', reason: 'Waiting for an archive reply.' });
    const done = await callTool(token, 'start_thread', { title: 'Answered already' });
    await callTool(token, 'update_thread', { thread_id: done.data.threadId, status: 'resolved', summary: 'Yes.', reason: 'Answered.' });
    await callTool(token, 'add_facts', {
      source_id: sourceId,
      facts: [
        { type: 'death_date', value: '1889', confidence: 'medium', person_id: 'p-piotr' },
        { type: 'death_date', value: '1901', confidence: 'medium', person_id: 'p-piotr' },
      ],
    });
    const proposal = await callTool(token, 'propose_relationship', { person1_id: 'p-pl', person2_id: 'p-karl', relationship: 'sibling', evidence: 'Both named in one register.', confidence: 0.5 });
    await callTool(token, 'log_search', { person_id: 'p-karl', thread_id: threadId, searches: [{ source: 'other', source_label: 'web', query: 'Exampleson Minsk', outcome: 'negative', notes: 'Nothing relevant.' }] });
    await mcp.familyDb.run(sql`INSERT INTO match_candidates (id, person_id, source_system, external_id, external_data, match_score, match_status, created_at) VALUES
      ('mc-1', 'p-karl', 'wikitree', 'W-1', '{"title":"Karl Exampleson","url":"https://example.org/w1"}', 0.8, 'pending', ${NOW}),
      ('mc-live', 'p-child', 'wikitree', 'W-2', ${JSON.stringify({ title: `Ivan ${LIVING_SURNAME}` })}, 0.9, 'pending', ${NOW})`);
    // Work the app has on a living person stays out.
    await mcp.familyDb.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES ('t-live', ${`Where is ${LIVING_SURNAME}?`}, 'active', 'p-child', 'u-alice', ${NOW}, ${NOW})`);
    await mcp.familyDb.run(sql`INSERT INTO factsheets (id, title, entity_type, status, created_by, created_at, updated_at) VALUES ('fs-live', ${LIVING_SURNAME}, 'person', 'draft', 'u-alice', ${NOW}, ${NOW})`);
    await mcp.familyDb.run(sql`INSERT INTO research_facts (id, person_id, factsheet_id, fact_type, fact_value, confidence, extraction_method, created_at, updated_at) VALUES ('f-live', 'p-child', 'fs-live', 'name', ${LIVING_SURNAME}, 'low', 'manual', ${NOW}, ${NOW})`);

    const res = await callTool(token, 'get_research_brief', {});
    expect(res.isError).toBe(false);
    expect(res.text).not.toContain(LIVING_SURNAME);
    const b = res.data;
    expect(b.subject).toEqual({ kind: 'family', name: 'Testovas', people: 6 });
    expect(b.open_work.threads.map((t: { id: string }) => t.id).sort()).toEqual([threadId, paused.data.threadId].sort());
    expect(b.open_work.threads.find((t: { id: string }) => t.id === threadId)).toMatchObject({ status: 'active', personId: 'p-karl', searches: 1 });
    expect(b.open_work.proposals).toEqual([{
      factsheetId: proposal.data.factsheetId, relationship: 'sibling',
      person1: expect.objectContaining({ id: expect.any(String), name: expect.any(String) }), person2: expect.objectContaining({ id: expect.any(String) }),
    }]);
    expect(b.open_work.conflicts).toHaveLength(2);
    expect(b.open_work.conflicts).toEqual(expect.arrayContaining([
      { person: { id: 'p-karl', name: 'Karl Exampleson' }, type: 'birth_date', values: expect.any(Array) },
      {
        person: { id: 'p-piotr', name: 'Piotr Exampleson' }, type: 'death_date',
        values: expect.arrayContaining([expect.objectContaining({ value: '1889' }), expect.objectContaining({ value: '1901' })]),
      },
    ]));
    expect(b.open_work.factsheets).toEqual([expect.objectContaining({ id: sheetId, title: 'Karl, miller', status: 'draft', facts: 3, conflicts: 1 })]);
    expect(b.open_work.hints).toEqual([{ person: { id: 'p-karl', name: 'Karl Exampleson' }, source: 'wikitree', record: 'Karl Exampleson', url: 'https://example.org/w1', score: 0.8 }]);
    expect(b.gaps.length).toBeGreaterThan(0);
    expect(b.searched).toEqual([expect.objectContaining({ query: 'Exampleson Minsk', outcome: 'negative', personId: 'p-karl', threadId })]);
    expect(b.counts).toMatchObject({ 'open_work.factsheets': 1, 'open_work.hints': 1 });
  });

  it('briefs a thread that was started without a person', async () => {
    const token = await seedToken();
    const thread = await callTool(token, 'start_thread', { title: 'Which parish covers Testville?' });
    const id = thread.data.threadId;
    const facts = await callTool(token, 'add_facts', { source_id: await source(token), facts: [{ type: 'name', value: 'Anton Sampleman', confidence: 'medium' }] });
    const sheet = await callTool(token, 'build_factsheet', { title: 'Anton Sampleman', fact_ids: facts.data.factIds, thread_id: id });
    await callTool(token, 'log_search', { thread_id: id, person_id: 'p-karl', searches: [{ source: 'other', source_label: 'web', query: 'Testville parish', outcome: 'found' }] });
    const res = await callTool(token, 'get_research_brief', { thread_id: id });
    expect(res.data.subject).toMatchObject({ kind: 'thread', id, title: 'Which parish covers Testville?', status: 'active' });
    expect(res.data.open_work.factsheets).toEqual([expect.objectContaining({ id: sheet.data.factsheetId, facts: 1 })]);
    expect(res.data.searched).toEqual([expect.objectContaining({ query: 'Testville parish' })]);
  });

  it('takes at most one of person_id, thread_id, factsheet_id', async () => {
    const token = await seedToken();
    const two = await callTool(token, 'get_research_brief', { person_id: 'p-karl', thread_id: 'x' });
    expect(two.isError).toBe(true);
    expect((await callTool(token, 'get_research_brief', { person_id: 'p-missing' })).isError).toBe(true);
  });

  it('refuses a living person, directly or through a thread', async () => {
    const token = await seedToken();
    const direct = await callTool(token, 'get_research_brief', { person_id: 'p-child' });
    expect(direct.isError).toBe(true);
    expect(direct.text).toContain('may be living');
    expect(direct.text).not.toContain(LIVING_SURNAME);
    await mcp.familyDb.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES ('t-live', 'Something', 'active', 'p-child', 'u-alice', ${NOW}, ${NOW})`);
    const viaThread = await callTool(token, 'get_research_brief', { thread_id: 't-live' });
    expect(viaThread.isError).toBe(true);
  });

  it('stays within 12,000 characters, cutting low-priority sections first and saying what was cut', async () => {
    const token = await seedToken();
    const src = await source(token);
    const longQuery = 'Exampleson Karl born Minsk Governorate 1850 parish register baptism index surname variants '.repeat(2);
    for (let i = 0; i < 40; i++) {
      await mcp.familyDb.run(sql`INSERT INTO search_attempts (id, person_id, provider_kind, provider_label, query, searched_at, outcome, notes, created_by, created_at, updated_at)
        VALUES (${`sa-${i}`}, 'p-karl', 'archive', ${`Testville archive ${i}`}, ${longQuery}, ${Date.UTC(2024, 0, 1 + i)}, 'negative', 'nothing', 'u-alice', ${Date.now()}, ${Date.now()})`);
    }
    await callTool(token, 'add_facts', {
      source_id: src,
      facts: Array.from({ length: 40 }, (_, i) => ({ type: 'residence', value: `Residence number ${i}, ${'Testville lane '.repeat(8)}`, confidence: 'low', person_id: 'p-karl' })),
    });
    const res = await callTool(token, 'get_research_brief', { person_id: 'p-karl' });
    expect(res.isError).toBe(false);
    expect(res.text.length).toBeLessThanOrEqual(12_000);
    const b = res.data;
    expect(b.subject).toMatchObject({ id: 'p-karl', name: 'Karl Exampleson' });
    expect(b.truncated.length).toBeGreaterThan(0);
    const cut = Object.fromEntries(b.truncated.map((t: { section: string }) => [t.section, t]));
    expect(cut.not_searched).toBeDefined();
    expect(cut.searched.total).toBe(40);
    expect(cut.searched.kept).toBeLessThan(40);
    expect(b.searched.length).toBe(cut.searched.kept);
    // newest kept
    expect(b.searched[0].query).toBeDefined();
    expect(b.counts.searched).toBe(40);
    // events of the person are intact
    expect(b.known.events.length).toBe(2);
  });
});
