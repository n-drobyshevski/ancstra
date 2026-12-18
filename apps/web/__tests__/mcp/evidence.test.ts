/**
 * Evidence through the connector: quotes on facts, source kind and
 * independence, update_source.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, seedToken as seedTokenFor, callTool } from './harness';

const mcp = setupMcpFamily({ familyName: 'Testovas', tmpPrefix: 'ancstra-mcp-evidence-', seed: async () => {} });
const seedToken = () => seedTokenFor(mcp, ['research']);

const EXCERPT = 'Baptised 3 March 1850,\n  Petr   son of Ivan\tTestov, in Testovka.';
let n = 0;
const url = () => `https://archive.example.test/${++n}/${Math.random().toString(36).slice(2)}`;

async function save(token: string, extra: Record<string, unknown> = {}, excerpt = EXCERPT) {
  const res = await callTool(token, 'save_source', { title: 'Testovka baptisms 1850', url: url(), excerpt, ...extra });
  return res;
}
const factRow = async (id: string) =>
  (await mcp.familyDb.all<{ quote: string | null; confidence: string }>(sql`SELECT quote, confidence FROM research_facts WHERE id = ${id}`))[0];
const factCount = async () => (await mcp.familyDb.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM research_facts`))[0].n;

describe('quote on a fact: add_facts', () => {
  it('stores a quote that occurs after whitespace is collapsed, and get_source / get_factsheet return it', async () => {
    const token = await seedToken();
    const src = (await save(token)).data.sourceId as string;
    const sheet = (await callTool(token, 'build_factsheet', { title: 'Petr Testov' })).data.factsheetId as string;
    const res = await callTool(token, 'add_facts', {
      source_id: src,
      facts: [{ type: 'birth_date', value: '3 March 1850', confidence: 'high', quote: 'Baptised 3 March 1850, Petr son of Ivan Testov', factsheet_id: sheet }],
    });
    expect(res.isError).toBe(false);
    const id = res.data.facts[0].id as string;
    expect((await factRow(id)).quote).toBe('Baptised 3 March 1850, Petr son of Ivan Testov');
    const got = await callTool(token, 'get_source', { source_id: src });
    expect(got.data.facts[0].quote).toBe('Baptised 3 March 1850, Petr son of Ivan Testov');
    const fs = await callTool(token, 'get_factsheet', { factsheet_id: sheet });
    expect(fs.data.facts[0].quote).toBe('Baptised 3 March 1850, Petr son of Ivan Testov');
  });

  it('reports every bad quote and every high-without-quote together, naming the facts, and saves nothing', async () => {
    const token = await seedToken();
    const src = (await save(token)).data.sourceId as string;
    const before = await factCount();
    const res = await callTool(token, 'add_facts', {
      source_id: src,
      facts: [
        { type: 'birth_date', value: '1850', confidence: 'medium', quote: 'BAPTISED 3 March 1850' }, // case differs
        { type: 'birth_place', value: 'Testovka', confidence: 'high' }, // high, no quote
        { type: 'surname', value: 'Testov', confidence: 'medium', quote: 'son of Ivan Testov' }, // fine
        { type: 'other', value: 'x', confidence: 'low', quote: 'Testovka' }, // fine: punctuation included
        { type: 'other', value: 'y', confidence: 'low', quote: 'in Testovka' }, // ". " is not part of it, still occurs
        { type: 'other', value: 'z', confidence: 'low', quote: 'Testovka;' }, // punctuation differs
      ],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('facts[0].quote');
    expect(res.text).toContain('facts[1]');
    expect(res.text).toContain('facts[5].quote');
    expect(res.text).not.toContain('facts[2]');
    expect(res.text).not.toContain('facts[3]');
    expect(res.text).not.toContain('facts[4]');
    expect(await factCount()).toBe(before);
  });

  it('accepts medium and low without a quote', async () => {
    const token = await seedToken();
    const src = (await save(token)).data.sourceId as string;
    const res = await callTool(token, 'add_facts', {
      source_id: src,
      facts: [{ type: 'surname', value: 'Testov', confidence: 'medium' }, { type: 'sex', value: 'M', confidence: 'low' }],
    });
    expect(res.isError).toBe(false);
  });
});

describe('quote on a fact: save_family_group', () => {
  const person = (facts: unknown[]) => [{ ref: 'a', title: 'Petr Testov', facts }];
  it('checks quotes against a new excerpt and names facts by path', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'save_family_group', {
      source: { title: 'Testovka baptisms 1850', url: url(), excerpt: EXCERPT },
      people: person([
        { type: 'given_name', value: 'Petr', confidence: 'high', quote: 'Petr son of Ivan Testov' },
        { type: 'birth_date', value: '1850', confidence: 'high' },
        { type: 'surname', value: 'Testov', confidence: 'medium', quote: 'petr' },
      ]),
      links: [],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('people[0].facts[1]');
    expect(res.text).toContain('people[0].facts[2].quote');
    expect(res.text).not.toContain('people[0].facts[0]');
  });

  it('checks quotes against the stored text of source.id and saves the quote', async () => {
    const token = await seedToken();
    const src = (await save(token)).data.sourceId as string;
    const bad = await callTool(token, 'save_family_group', {
      source: { id: src }, people: person([{ type: 'surname', value: 'Testov', confidence: 'medium', quote: 'not in the text' }]), links: [],
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('people[0].facts[0].quote');
    const ok = await callTool(token, 'save_family_group', {
      source: { id: src }, people: person([{ type: 'surname', value: 'Testov', confidence: 'high', quote: 'son of Ivan   Testov' }]), links: [],
    });
    expect(ok.isError).toBe(false);
    expect((await factRow(ok.data.people[0].factIds[0])).quote).toBe('son of Ivan   Testov');
  });
});

describe('quote on a fact: update_facts', () => {
  async function plainFact(token: string, confidence = 'medium') {
    const src = (await save(token)).data.sourceId as string;
    const res = await callTool(token, 'add_facts', { source_id: src, facts: [{ type: 'birth_date', value: '1850', confidence }] });
    return { src, id: res.data.facts[0].id as string };
  }

  it('refuses high on a fact without a quote, accepts it with a verified quote in the same change', async () => {
    const token = await seedToken();
    const { id } = await plainFact(token);
    const refused = await callTool(token, 'update_facts', { changes: [{ fact_id: id, confidence: 'high' }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('changes[0]');
    expect((await factRow(id)).confidence).toBe('medium');
    const wrong = await callTool(token, 'update_facts', { changes: [{ fact_id: id, confidence: 'high', quote: 'Baptised 1850' }] });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain('changes[0].quote');
    const ok = await callTool(token, 'update_facts', { changes: [{ fact_id: id, confidence: 'high', quote: 'Baptised 3 March 1850, Petr' }] });
    expect(ok.isError).toBe(false);
    expect(await factRow(id)).toEqual({ quote: 'Baptised 3 March 1850, Petr', confidence: 'high' });
    // A stored quote later covers a plain re-confirmation.
    const again = await callTool(token, 'update_facts', { changes: [{ fact_id: id, confidence: 'high' }] });
    expect(again.isError).toBe(false);
  });

  it('leaves existing high facts without a quote alone', async () => {
    const token = await seedToken();
    const { src } = await plainFact(token);
    const now = new Date().toISOString();
    await mcp.familyDb.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, research_item_id, confidence, provenance, extraction_method, contested, created_at, updated_at)
      VALUES ('old-high', 'birth_place', 'Testovka', ${src}, 'high', 'derived', 'ai_extracted', 0, ${now}, ${now})`);
    const res = await callTool(token, 'update_facts', { changes: [{ fact_id: 'old-high', value: 'Testovka, Testov district', reason: 'fuller wording' }] });
    expect(res.isError).toBe(false);
    expect(await factRow('old-high')).toEqual({ quote: null, confidence: 'high' });
  });
});

describe('source kind and derivation', () => {
  it('save_source stores source_kind and derived_from_source_id; get_source returns them', async () => {
    const token = await seedToken();
    const a = (await save(token, { source_kind: 'primary' })).data.sourceId as string;
    const b = (await save(token, { source_kind: 'derivative', derived_from_source_id: a }, 'A reprint of the baptism entry, long enough.')).data.sourceId as string;
    const got = await callTool(token, 'get_source', { source_id: b });
    expect(got.data).toMatchObject({ sourceKind: 'derivative', derivedFromSourceId: a });
    expect((await callTool(token, 'get_source', { source_id: a })).data).toMatchObject({ sourceKind: 'primary', derivedFromSourceId: null });
  });

  it('save_source refuses an unknown derived_from_source_id and an unknown kind', async () => {
    const token = await seedToken();
    const missing = await save(token, { derived_from_source_id: 'no-such-source' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('no-such-source');
    const bad = await callTool(token, 'save_source', { title: 'Some record', url: url(), excerpt: EXCERPT, source_kind: 'hearsay' });
    expect(bad.isError).toBe(true);
  });

  it('save_family_group accepts source_kind and derived_from_source_id on a new source', async () => {
    const token = await seedToken();
    const a = (await save(token, { source_kind: 'primary' })).data.sourceId as string;
    const res = await callTool(token, 'save_family_group', {
      source: { title: 'Index of Testovka baptisms', url: url(), excerpt: EXCERPT + ' (index)', source_kind: 'derivative', derived_from_source_id: a },
      people: [{ ref: 'a', title: 'Petr Testov', facts: [{ type: 'surname', value: 'Testov', confidence: 'medium' }] }],
      links: [],
    });
    expect(res.isError).toBe(false);
    expect((await callTool(token, 'get_source', { source_id: res.data.sourceId })).data).toMatchObject({ sourceKind: 'derivative', derivedFromSourceId: a });
    const noId = await callTool(token, 'save_family_group', {
      source: { id: a, source_kind: 'primary' },
      people: [{ ref: 'a', title: 'Petr Testov', facts: [{ type: 'surname', value: 'Testov', confidence: 'medium' }] }],
      links: [],
    });
    expect(noId.isError).toBe(true);
    expect(noId.text).toContain('source.source_kind');
    const unknown = await callTool(token, 'save_family_group', {
      source: { title: 'Another index', url: url(), excerpt: EXCERPT + ' (second index)', derived_from_source_id: 'nope' },
      people: [{ ref: 'a', title: 'Petr Testov', facts: [{ type: 'surname', value: 'Testov', confidence: 'medium' }] }],
      links: [],
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('source.derived_from_source_id');
  });

  it('update_source sets and clears the fields, refuses loops, never touches the excerpt', async () => {
    const token = await seedToken();
    const a = (await save(token)).data.sourceId as string;
    const b = (await save(token, {}, 'Second excerpt, different text entirely.')).data.sourceId as string;
    const set = await callTool(token, 'update_source', { source_id: b, source_kind: 'derivative', derived_from_source_id: a });
    expect(set.isError).toBe(false);
    expect(set.data).toMatchObject({ sourceId: b, sourceKind: 'derivative', derivedFromSourceId: a });
    const loop = await callTool(token, 'update_source', { source_id: a, derived_from_source_id: b });
    expect(loop.isError).toBe(true);
    const self = await callTool(token, 'update_source', { source_id: a, derived_from_source_id: a });
    expect(self.isError).toBe(true);
    const clear = await callTool(token, 'update_source', { source_id: b, derived_from_source_id: null, source_kind: null });
    expect(clear.data).toMatchObject({ sourceKind: null, derivedFromSourceId: null });
    expect((await callTool(token, 'update_source', { source_id: b })).isError).toBe(true);
    expect((await callTool(token, 'update_source', { source_id: b, full_text: 'changed' })).isError).toBe(true);
    const full = await mcp.familyDb.all<{ full_text: string }>(sql`SELECT full_text FROM research_items WHERE id = ${b}`);
    expect(full[0].full_text).toBe('Second excerpt, different text entirely.');
  });
});

describe('get_factsheet: independent sources and confidence warnings', () => {
  it('counts reprints once, counts compatible values together and warns without changing confidence', async () => {
    const token = await seedToken();
    const primary = (await save(token, { source_kind: 'primary' }, 'Register: Petr Testov born 3 March 1850 in Testovka.')).data.sourceId as string;
    const reprint = (await save(token, { source_kind: 'derivative', derived_from_source_id: primary }, 'Reprint: Petr Testov born abt 1850 in Testovka.')).data.sourceId as string;
    const index = (await save(token, { source_kind: 'derivative' }, 'Index of births: Testov, Petr, 1850.')).data.sourceId as string;
    const book = (await save(token, { source_kind: 'authored' }, 'A local history says Petr Testov was born in 1850.')).data.sourceId as string;
    const sheet = (await callTool(token, 'build_factsheet', { title: 'Petr Testov' })).data.factsheetId as string;
    const add = async (src: string, type: string, value: string, quote: string, confidence = 'medium') =>
      (await callTool(token, 'add_facts', { source_id: src, facts: [{ type, value, confidence, quote, factsheet_id: sheet }] })).data.facts[0].id as string;
    const f1 = await add(primary, 'birth_date', '3 March 1850', 'Petr Testov born 3 March 1850', 'high');
    const f2 = await add(reprint, 'birth_date', 'abt 1850', 'born abt 1850');
    const f3 = await add(index, 'birth_date', '1850', 'Testov, Petr, 1850');
    const f4 = await add(book, 'birth_place', 'Testovka', 'was born in 1850', 'high'); // high on an authored source only
    const f5 = await add(index, 'surname', 'Testov', 'Testov, Petr', 'high'); // high on one derivative source
    const f6 = await add(primary, 'sex', 'M', 'Petr Testov born', 'high'); // high on one primary: fine

    const res = await callTool(token, 'get_factsheet', { factsheet_id: sheet });
    const by = new Map<string, { independentSources: number; confidence: string }>(res.data.facts.map((f: { id: string; independentSources: number; confidence: string }) => [f.id, f]));
    // primary + reprint of it = one document; the index is a second.
    expect(by.get(f1)!.independentSources).toBe(2);
    expect(by.get(f2)!.independentSources).toBe(2);
    expect(by.get(f3)!.independentSources).toBe(2);
    expect(by.get(f4)!.independentSources).toBe(1);
    expect(by.get(f5)!.independentSources).toBe(1);
    const warned = (res.data.warnings as Array<{ factId: string; message: string }>).map((w) => w.factId).sort();
    expect(warned).toEqual([f4, f5].sort());
    expect(warned).not.toContain(f1);
    expect(warned).not.toContain(f6);
    expect(by.get(f4)!.confidence).toBe('high');
    expect(by.get(f5)!.confidence).toBe('high');
  });

  it('treats a source of unknown kind as derivative: two independent ones allow high', async () => {
    const token = await seedToken();
    const a = (await save(token, {}, 'First list: Anna Testova, born 1852.')).data.sourceId as string;
    const b = (await save(token, {}, 'Second list: Anna Testova, born 1852.')).data.sourceId as string;
    const sheet = (await callTool(token, 'build_factsheet', { title: 'Anna Testova' })).data.factsheetId as string;
    const f = (await callTool(token, 'add_facts', { source_id: a, facts: [{ type: 'birth_date', value: '1852', confidence: 'high', quote: 'Anna Testova, born 1852', factsheet_id: sheet }] })).data.facts[0].id;
    let res = await callTool(token, 'get_factsheet', { factsheet_id: sheet });
    expect(res.data.warnings).toHaveLength(1);
    await callTool(token, 'add_facts', { source_id: b, facts: [{ type: 'birth_date', value: '1852', confidence: 'medium', factsheet_id: sheet }] });
    res = await callTool(token, 'get_factsheet', { factsheet_id: sheet });
    expect(res.data.warnings).toEqual([]);
    expect(res.data.facts.find((x: { id: string }) => x.id === f).independentSources).toBe(2);
  });
});
