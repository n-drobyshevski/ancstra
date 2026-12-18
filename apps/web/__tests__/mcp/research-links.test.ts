/**
 * get_research_links through the real `/api/mcp` route (shared harness in harness.ts).
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, NOW, rpc, callTool } from './harness';

const mcp = setupMcpFamily({
  familyName: 'Kowalewskis',
  tmpPrefix: 'ancstra-mcp-links-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-jan', given: 'Jan', surname: 'Kowalewski', birth: '12 MAR 1890', birthPlace: 'Minsk', death: 'ABT 1951' });
    await insertPerson(db, { id: 'p-ewa', given: 'Ewa', surname: 'Zielinska', living: true, birth: '12 MAR 1890', birthPlace: 'Minsk' });
  },
  beforeEachTest: async (ctx) => {
    await ctx.familyDb.run(sql`DELETE FROM research_link_pins`);
    await ctx.familyDb.run(sql`DELETE FROM research_links`);
  },
});
const seedToken = (scopes: string[]) => seedTokenFor(mcp, scopes);

type Link = {
  key: string; name: string; url: string; home_url: string; host: string; region: string;
  category: string; languages: string[]; custom: boolean; pinned: boolean; prefilled: boolean;
  template_status: string | null;
};

describe('get_research_links', () => {
  it('prefills FamilySearch and OBD Memorial for a deceased person', async () => {
    const token = await seedToken(['research']);
    const { isError, data } = await callTool(token, 'get_research_links', { person_id: 'p-jan' });
    expect(isError).toBe(false);
    expect(data.prefilled).toBe(true);
    expect(data.person).toEqual({
      id: 'p-jan', name: 'Jan Kowalewski', birth_year: 1890, death_year: 1951, birth_place: 'Minsk',
    });
    const links = data.links as Link[];
    const fs = links.find((l) => l.key === 'builtin:familysearch')!;
    expect(fs.prefilled).toBe(true);
    expect(fs.url).toContain('Kowalewski');
    expect(fs.url).not.toBe(fs.home_url);
    expect(fs.host).toBe('www.familysearch.org');
    const obd = links.find((l) => l.key === 'builtin:obd-memorial')!;
    expect(obd.url).toContain('Kowalewski');
    expect(obd.template_status).toBeTruthy();
    expect(obd.pinned).toBe(false);
  });

  it('gives a living person home URLs and never their name', async () => {
    const token = await seedToken(['research']);
    const { data, text } = await callTool(token, 'get_research_links', { person_id: 'p-ewa' });
    expect(data.prefilled).toBe(false);
    expect(data.person).toEqual({ id: 'p-ewa' });
    expect(data.note).toMatch(/living/i);
    for (const l of data.links as Link[]) {
      expect(l.prefilled).toBe(false);
      if (!l.custom) expect(l.url).toBe(l.home_url);
    }
    expect(text).not.toMatch(/Ewa|Zielinska|1890/);
  });

  it('puts the caller\'s pins first, then custom links, then the catalogue, ignoring other users\' pins', async () => {
    await mcp.familyDb.run(sql`INSERT INTO research_links (id, name, url_template, region, category, created_by, created_at, updated_at) VALUES ('c1', 'Parish site', 'https://parish.example.test/search?q={fullName}', 'pl', 'vital', 'u-alice', ${NOW}, ${NOW})`);
    await mcp.familyDb.run(sql`INSERT INTO research_link_pins (user_id, link_key, created_at) VALUES ('u-alice', 'builtin:jewishgen', '2026-01-01T00:00:00.000Z'), ('u-alice', 'custom:c1', '2026-01-02T00:00:00.000Z'), ('u-bob', 'builtin:bing', '2026-01-01T00:00:00.000Z')`);
    const token = await seedToken(['research']);
    const { data } = await callTool(token, 'get_research_links', { person_id: 'p-jan' });
    const links = data.links as Link[];
    expect(links.slice(0, 2).map((l) => l.key)).toEqual(['builtin:jewishgen', 'custom:c1']);
    expect(links.filter((l) => l.pinned).map((l) => l.key)).toEqual(['builtin:jewishgen', 'custom:c1']);
    expect(links.find((l) => l.key === 'builtin:bing')!.pinned).toBe(false);
    const custom = links.find((l) => l.key === 'custom:c1')!;
    expect(custom).toMatchObject({ custom: true, prefilled: true, host: 'parish.example.test' });
    expect(custom.url).toContain('Jan%20Kowalewski');

    await mcp.familyDb.run(sql`DELETE FROM research_link_pins`);
    const unpinned = (await callTool(token, 'get_research_links', {})).data.links as Link[];
    expect(unpinned[0].key).toBe('custom:c1');
    expect(unpinned[0].prefilled).toBe(false);
    expect(unpinned[0].url).not.toContain('%20');
    expect(unpinned[1].custom).toBe(false);
  });

  it('filters by region and category', async () => {
    await mcp.familyDb.run(sql`INSERT INTO research_links (id, name, url_template, region, category, created_by, created_at, updated_at) VALUES ('c2', 'Elsewhere', 'https://x.example.test/?q={surname}', 'global', 'web', 'u-alice', ${NOW}, ${NOW})`);
    const token = await seedToken(['research']);
    const pl = (await callTool(token, 'get_research_links', { region: 'pl' })).data.links as Link[];
    expect(pl.length).toBeGreaterThan(0);
    expect(pl.every((l) => l.region === 'pl')).toBe(true);
    const jewish = (await callTool(token, 'get_research_links', { category: 'jewish', region: 'global' })).data.links as Link[];
    expect(jewish.map((l) => l.key)).toEqual(expect.arrayContaining(['builtin:jewishgen', 'builtin:yad-vashem']));
    expect(jewish.every((l) => l.category === 'jewish')).toBe(true);
    const bad = await rpc(token, 'tools/call', { name: 'get_research_links', arguments: { region: 'mars' } });
    expect(bad.body.result.isError ?? Boolean(bad.body.error)).toBeTruthy();
  });

  it('reports an unknown person', async () => {
    const token = await seedToken(['research']);
    const res = await callTool(token, 'get_research_links', { person_id: 'nope' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/No person nope/);
  });

  it('refuses a role without research access', async () => {
    await mcp.central.update(centralSchema.familyMembers).set({ role: 'viewer' }).run();
    const token = await seedToken(['research']);
    const res = await callTool(token, 'get_research_links', { person_id: 'p-jan' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/^Not allowed/);
  });
});
