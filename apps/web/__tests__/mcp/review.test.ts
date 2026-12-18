/**
 * review_factsheet, the ready gate of build_factsheet, suggest_links and
 * get_family_group through the real /api/mcp route.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool } from './harness';

const SURNAME = 'Zzlivingtestova';
const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-review-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: SURNAME, living: true, birth: '1960' });
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

let n = 0;
/** A source whose excerpt lists the facts, and a factsheet with them (every fact quoted). */
async function sheet(token: string, title: string, facts: Array<[string, string]>, opts: { ready?: boolean } = {}) {
  const src = await callTool(token, 'save_source', {
    title: `Register entry for ${title}`,
    url: `https://archive.example.test/r/${++n}`,
    excerpt: `Entry ${n}: ${facts.map(([t, v]) => `${t} ${v}`).join('; ')}.`,
    source_kind: 'primary',
  });
  const added = await callTool(token, 'add_facts', {
    source_id: src.data.sourceId,
    facts: facts.map(([type, value]) => ({ type, value, confidence: 'medium', quote: `${type} ${value}` })),
  });
  const built = await callTool(token, 'build_factsheet', { title, fact_ids: added.data.factIds, ...(opts.ready ? { ready: true } : {}) });
  return { id: built.data.factsheetId as string, factIds: added.data.factIds as string[], built };
}
const status = async (id: string) => (await mcp.familyDb.all<{ status: string }>(sql`SELECT status FROM factsheets WHERE id = ${id}`))[0].status;

describe('review_factsheet', () => {
  it('reports blocking issues and warnings, and writes nothing', async () => {
    const token = await seedToken();
    const s = await sheet(token, 'Karl Exampleson', [['birth_date', '1850'], ['death_date', '1840']]);
    const res = await callTool(token, 'review_factsheet', { factsheet_id: s.id });
    expect(res.isError).toBe(false);
    expect(res.data.ready).toBe(false);
    expect(res.data.blocking.map((i: { code: string }) => i.code)).toContain('date_died_after_birth');
    expect(res.data.warnings).toEqual(expect.any(Array));
    expect(await status(s.id)).toBe('draft');
  });

  it('blocks a quote that is not in the excerpt (stored quote tampered with)', async () => {
    const token = await seedToken();
    const s = await sheet(token, 'Anna Exampleson', [['birth_date', '1850']]);
    await mcp.familyDb.run(sql`UPDATE research_facts SET quote = 'born in 1851' WHERE id = ${s.factIds[0]}`);
    const res = await callTool(token, 'review_factsheet', { factsheet_id: s.id });
    expect(res.data.blocking).toEqual([expect.objectContaining({ code: 'quote_not_in_source', factId: s.factIds[0] })]);
  });

  it('shows a factsheet tied to a living person as an id only', async () => {
    const token = await seedToken();
    const s = await sheet(token, `Ivan ${SURNAME}`, [['birth_date', '1960']]);
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = 'p-live' WHERE id = ${s.factIds[0]}`);
    const res = await callTool(token, 'review_factsheet', { factsheet_id: s.id });
    expect(res.data.blocking.map((i: { code: string }) => i.code)).toEqual(['linked_to_living_person']);
    expect(res.data.title).toBeNull();
    expect(res.text).not.toContain(SURNAME);
  });

  it('errors for an unknown factsheet', async () => {
    const res = await callTool(await seedToken(), 'review_factsheet', { factsheet_id: 'nope' });
    expect(res.isError).toBe(true);
  });
});

describe('build_factsheet ready gate', () => {
  it('refuses ready with blocking issues, listing them, and keeps the factsheet a draft', async () => {
    const token = await seedToken();
    const s = await sheet(token, 'Karl Exampleson', [['birth_date', '1850'], ['death_date', '1840']]);
    const res = await callTool(token, 'build_factsheet', { factsheet_id: s.id, ready: true });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('date_died_after_birth');
    expect(res.text).toContain(s.id);
    expect(await status(s.id)).toBe('draft');
  });

  it('check_only returns the review and writes nothing', async () => {
    const token = await seedToken();
    const s = await sheet(token, 'Karl Exampleson', [['birth_date', '1850'], ['death_date', '1840']]);
    const res = await callTool(token, 'build_factsheet', { factsheet_id: s.id, ready: true, check_only: true, title: 'Changed title', notes: 'changed' });
    expect(res.isError).toBe(false);
    expect(res.data.checkOnly).toBe(true);
    expect(res.data.ready).toBe(false);
    expect(res.data.blocking.length).toBeGreaterThan(0);
    expect(await status(s.id)).toBe('draft');
    const row = (await mcp.familyDb.all<{ title: string; notes: string | null }>(sql`SELECT title, notes FROM factsheets WHERE id = ${s.id}`))[0];
    expect(row).toEqual({ title: 'Karl Exampleson', notes: null });
    const needsId = await callTool(token, 'build_factsheet', { title: 'New', check_only: true });
    expect(needsId.isError).toBe(true);
  });

  it('marks a clean factsheet ready; after a fix the same call succeeds', async () => {
    const token = await seedToken();
    const s = await sheet(token, 'Karl Exampleson', [['birth_date', '1850'], ['death_date', '1840']]);
    expect((await callTool(token, 'build_factsheet', { factsheet_id: s.id, ready: true })).isError).toBe(true);
    const fix = await callTool(token, 'update_facts', { changes: [{ fact_id: s.factIds[1], value: '1920', reason: 'The register says 1920.' }] });
    expect(fix.isError).toBe(false);
    const ok = await callTool(token, 'build_factsheet', { factsheet_id: s.id, ready: true });
    expect(ok.isError).toBe(false);
    expect(ok.data.status).toBe('ready');
    expect(await status(s.id)).toBe('ready');
  });

  it('does not touch a factsheet that is already ready', async () => {
    const token = await seedToken();
    const s = await sheet(token, 'Karl Exampleson', [['birth_date', '1850'], ['death_date', '1840']]);
    await mcp.familyDb.run(sql`UPDATE factsheets SET status = 'ready' WHERE id = ${s.id}`);
    const res = await callTool(token, 'build_factsheet', { factsheet_id: s.id, notes: 'still fine', ready: true });
    expect(res.isError).toBe(false);
    expect(await status(s.id)).toBe('ready');
    const review = await callTool(token, 'review_factsheet', { factsheet_id: s.id });
    expect(review.data.blocking.length).toBeGreaterThan(0);
    expect(await status(s.id)).toBe('ready');
  });
});

describe('suggest_links', () => {
  it('suggests factsheets whose names agree with relative-name facts, and only suggests', async () => {
    const token = await seedToken();
    const son = await sheet(token, 'Record A', [['given_name', 'Pyotr'], ['surname', 'Ztestov'], ['parent_name', 'Ivan Ztestov']]);
    const father = await sheet(token, 'Record B', [['given_name', 'Ivan'], ['surname', 'Ztestov']]);
    const res = await callTool(token, 'suggest_links', { factsheet_id: son.id });
    expect(res.isError).toBe(false);
    expect(res.data.suggestions).toEqual([
      expect.objectContaining({ factsheetId: father.id, title: 'Record B', relationship: 'parent_child', role: 'parent', score: expect.any(Number), why: expect.stringContaining('parent_name') }),
    ]);
    const links = await mcp.familyDb.all<{ c: number }>(sql`SELECT COUNT(*) AS c FROM factsheet_links WHERE from_factsheet_id IN (${son.id}, ${father.id})`);
    expect(links[0].c).toBe(0);
  });

  it('masks a suggested factsheet tied to a living person and refuses a living one', async () => {
    const token = await seedToken();
    const son = await sheet(token, 'Record C', [['parent_name', `Ivan ${SURNAME}`]]);
    const livingSheet = await sheet(token, `Ivan ${SURNAME} (b. 1960)`, [['given_name', 'Ivan'], ['surname', SURNAME]]);
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = 'p-live' WHERE id = ${livingSheet.factIds[0]}`);
    const res = await callTool(token, 'suggest_links', { factsheet_id: son.id });
    expect(res.data.suggestions[0]).toMatchObject({ factsheetId: livingSheet.id, title: 'Living person', living: true });
    expect(res.text).not.toContain(SURNAME);
    const refused = await callTool(token, 'suggest_links', { factsheet_id: livingSheet.id });
    expect(refused.isError).toBe(true);
    expect(refused.text).not.toContain(SURNAME);
  });
});

describe('get_family_group', () => {
  it('lists every member of the cluster with facts, links, a review and the blockers to promoting them together', async () => {
    const token = await seedToken();
    const father = await sheet(token, 'Ivan Ztestov', [['given_name', 'Ivan'], ['surname', 'Ztestov'], ['birth_date', '1820']], { ready: true });
    const son = await sheet(token, 'Pyotr Ztestov', [['given_name', 'Pyotr'], ['surname', 'Ztestov'], ['birth_date', '1850'], ['parent_name', 'Ivan Ztestov']]);
    const outsider = await sheet(token, 'Somebody else', [['birth_date', '1700']]);
    await callTool(token, 'link_factsheets', { from_factsheet_id: father.id, to_factsheet_id: son.id, relationship: 'parent_child', confidence: 'medium' });
    const res = await callTool(token, 'get_family_group', { factsheet_id: son.id });
    expect(res.isError).toBe(false);
    const members = res.data.members as Array<{ factsheetId: string; title: string; status: string; facts: { count: number }; review: { blocking: unknown[]; warnings: unknown[] } }>;
    expect(members.map((m) => m.factsheetId).sort()).toEqual([father.id, son.id].sort());
    expect(members.find((m) => m.factsheetId === outsider.id)).toBeUndefined();
    expect(members.find((m) => m.factsheetId === son.id)).toMatchObject({ status: 'draft', facts: { count: 4 }, review: { blocking: [] } });
    expect(res.data.links).toEqual([expect.objectContaining({ from: father.id, to: son.id, relationship: 'parent_child' })]);
    // The son is still a draft: promoting the group together is blocked by it.
    expect(res.data.promotable).toBe(false);
    expect(res.data.clusterBlockers.join(' ')).toContain('Pyotr Ztestov');
    await callTool(token, 'build_factsheet', { factsheet_id: son.id, ready: true });
    const again = await callTool(token, 'get_family_group', { factsheet_id: father.id });
    expect(again.data.clusterBlockers).toEqual([]);
    expect(again.data.promotable).toBe(true);
  });

  it('shows a member tied to a living person as an id only', async () => {
    const token = await seedToken();
    const a = await sheet(token, 'Karl Exampleson', [['birth_date', '1850']]);
    const b = await sheet(token, `Ivan ${SURNAME}`, [['birth_date', '1960']]);
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = 'p-live' WHERE id = ${b.factIds[0]}`);
    await callTool(token, 'link_factsheets', { from_factsheet_id: a.id, to_factsheet_id: b.id, relationship: 'parent_child', confidence: 'low' });
    const res = await callTool(token, 'get_family_group', { factsheet_id: a.id });
    expect(res.text).not.toContain(SURNAME);
    expect(res.data.members.find((m: { factsheetId: string }) => m.factsheetId === b.id)).toMatchObject({ title: 'Living person', living: true });
    expect(res.data.promotable).toBe(false);
  });
});
