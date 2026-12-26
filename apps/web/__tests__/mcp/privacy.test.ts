/**
 * No MCP response may carry the name of a living person from the tree.
 *
 * `SCENARIOS` has one entry per tool. The "covers every tool" test fails when
 * `tools/list` returns a tool with no entry, so a new tool must add a
 * scenario that points at the living person before it can ship.
 *
 * The distinctive surname below belongs to living people only. Inputs in the
 * scenarios never contain it (except one factsheet that needs an exact name
 * to reach the strong-duplicate path, whose facts are never echoed), so any
 * appearance in a response is a leak from the tree.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { refreshSummary } from '@ancstra/db';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, afterAll } from 'vitest';
import { setupMcpFamily, insertPerson, seedToken, rpc, callTool, NOW } from './harness';

const SURNAME = 'Zzlivingtestova';
const LIVING = 'p-living';
const LIVING_TWIN = 'p-living-twin'; // has a father in the tree: reaches a strong duplicate score
const FATHER = 'p-father';
const SPOUSE = 'p-spouse';
const REFUSAL = 'This person may be living. Ancstra does not research living people through the connector.';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-privacy-',
  seed: async (db) => {
    await insertPerson(db, { id: LIVING, given: 'Ivan', surname: SURNAME, living: true, birth: '1960', birthPlace: 'Testville' });
    await insertPerson(db, { id: LIVING_TWIN, given: 'Petr', surname: SURNAME, living: true, birth: '1955', birthPlace: 'Testville' });
    await insertPerson(db, { id: FATHER, given: 'Karl', surname: 'Exampleson', birth: '1925', death: '1990' });
    await insertPerson(db, { id: SPOUSE, given: 'Maria', surname: 'Exampleson', sex: 'F', birth: '1962', death: '2010' });
    await db.run(sql`INSERT INTO families (id, partner1_id, relationship_type, created_at, updated_at) VALUES ('fam-1', ${FATHER}, 'married', ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('ch-1', 'fam-1', ${LIVING}, ${NOW}), ('ch-2', 'fam-1', ${LIVING_TWIN}, ${NOW})`);
    await db.run(sql`INSERT INTO families (id, partner1_id, partner2_id, relationship_type, created_at, updated_at) VALUES ('fam-2', ${LIVING}, ${SPOUSE}, 'married', ${NOW}, ${NOW})`);
    for (const id of [LIVING, LIVING_TWIN, FATHER, SPOUSE]) await refreshSummary(db, id);
  },
});

afterEach(() => vi.unstubAllGlobals());

// create_family writes a database file under the data directory.
let dataDir = '';
let previousDataDir: string | undefined;
beforeAll(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-mcp-privacy-data-'));
  previousDataDir = process.env.ANCSTRA_DATA_DIR;
  process.env.ANCSTRA_DATA_DIR = dataDir;
});
afterAll(() => {
  if (previousDataDir === undefined) delete process.env.ANCSTRA_DATA_DIR;
  else process.env.ANCSTRA_DATA_DIR = previousDataDir;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/** An invented file whose first man looks like the living person (same given name, birth year and place, a surname that starts alike). */
const LOOK_ALIKE_GEDCOM = [
  '0 HEAD', '1 CHAR UTF-8',
  '0 @I1@ INDI', '1 NAME Ivan /Zzlivingtestov/', '1 SEX M', '1 BIRT', '2 DATE 1960', '2 PLAC Testville',
  '0 @I2@ INDI', '1 NAME Olga /Zzlivingtestov/', '1 SEX F', '1 BIRT', '2 DATE 1958', '2 DEAT', '3 DATE 2020',
  '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@',
  '0 TRLR', '',
].join('\n');

type Call = (
  name: string,
  args: Record<string, unknown>,
  opts?: { echoesInput?: boolean },
) => Promise<{ isError: boolean; text: string; data: any }>;
/** A scenario returns every response text it produced. */
type Scenario = (call: Call) => Promise<string[]>;

/**
 * Calls a tool, records its text, returns the parsed result. `echoesInput`
 * skips recording for a call whose response repeats what the caller itself
 * just sent (add_facts returns each fact's value); nothing was looked up.
 */
function recorder(token: string) {
  const texts: string[] = [];
  const call: Call = async (name, args, opts) => {
    const res = await callTool(token, name, args);
    if (!opts?.echoesInput) texts.push(res.text);
    return res;
  };
  return { call, texts };
}

/** A deceased-person source and a thread, for scenarios that need ids to attach facts to. */
async function baseline(call: Call) {
  const thread = await call('start_thread', { title: 'Where was Karl Exampleson born?', person_id: FATHER });
  const source = await call('save_source', {
    title: 'Parish register, Testville, 1925',
    url: `https://example.org/records/${Math.random().toString(36).slice(2)}`,
    excerpt: 'Karl, son of Jozef Exampleson, baptised in Testville in 1925',
    person_ids: [FATHER],
    thread_id: thread.data.threadId,
  });
  return { threadId: thread.data.threadId as string, sourceId: source.data.sourceId as string };
}

/** A draft factsheet that partly matches the living person (given name and birth year), so it lists them as a duplicate. */
async function lookAlikeFactsheet(call: Call, sourceId: string, ready = false) {
  const facts = await call('add_facts', {
    source_id: sourceId,
    facts: [
      { type: 'name', value: 'Ivan', confidence: 'low' },
      { type: 'birth_date', value: '1960', confidence: 'low' },
    ],
  });
  const sheet = await call('build_factsheet', { title: 'Ivan b. 1960 (look-alike)', fact_ids: facts.data.factIds, ready });
  return sheet.data.factsheetId as string;
}

const SQUARE = [{ lat: 50, lng: 20 }, { lat: 50, lng: 30 }, { lat: 60, lng: 30 }, { lat: 60, lng: 20 }];

const SCENARIOS: Record<string, Scenario> = {
  get_map: async (call) => {
    await call('get_map', { include_corners: true });
    await call('get_map', { person_id: FATHER });
    expect((await call('get_map', { person_id: LIVING })).isError).toBe(true);
    return [];
  },

  look_up_places: async (call) => {
    await call('look_up_places', { places: ['Testville'] });
    return [];
  },

  set_map_pins: async (call) => {
    await call('set_map_pins', { pins: [{ place: 'Testville', lat: 55, lng: 25 }] });
    await call('get_map', {});
    await call('set_map_pins', { remove: ['Testville'] });
    return [];
  },

  save_map_area: async (call) => {
    const a = await call('save_map_area', { name: 'Testville district', corners: SQUARE, place: 'Testville' });
    await call('delete_map_area', { area_id: a.data.id });
    return [];
  },

  delete_map_area: async (call) => {
    const a = await call('save_map_area', { name: 'Gone', corners: SQUARE });
    await call('delete_map_area', { area_id: a.data.id });
    return [];
  },

  list_tree_groups: async (call) => {
    const g = await call('create_tree_group', { name: 'Testville', kind: 'place', place_query: 'Testville' });
    await call('list_tree_groups', {});
    await call('delete_tree_group', { group_id: g.data.id });
    return [];
  },

  preview_place_group: async (call) => {
    await call('preview_place_group', { place_query: 'Testville' });
    return [];
  },

  create_tree_group: async (call) => {
    const g = await call('create_tree_group', { name: 'Living line', kind: 'manual', person_ids: [LIVING, FATHER] });
    await call('delete_tree_group', { group_id: g.data.id });
    return [];
  },

  update_tree_group: async (call) => {
    const g = await call('create_tree_group', { name: 'Testville', kind: 'place', place_query: 'Testville' });
    await call('update_tree_group', { group_id: g.data.id, colour: 'rose' });
    await call('delete_tree_group', { group_id: g.data.id });
    return [];
  },

  set_tree_group_members: async (call) => {
    const g = await call('create_tree_group', { name: 'Mixed', kind: 'manual' });
    await call('set_tree_group_members', { group_id: g.data.id, add: [LIVING, LIVING_TWIN, FATHER] });
    await call('set_tree_group_members', { group_id: g.data.id, remove: [LIVING] });
    await call('delete_tree_group', { group_id: g.data.id });
    return [];
  },

  delete_tree_group: async (call) => {
    const g = await call('create_tree_group', { name: 'Gone', kind: 'manual', person_ids: [LIVING] });
    await call('delete_tree_group', { group_id: g.data.id });
    return [];
  },

  get_tree_layout: async (call) => {
    await call('get_tree_layout', {});
    await call('get_tree_layout', { person_ids: [LIVING], include: 'ancestors' });
    await call('get_tree_layout', { layout_id: 'nope' });
    return [];
  },

  update_tree_layout: async (call) => {
    await call('update_tree_layout', { arrange: 'rows', colour: [{ person_ids: [LIVING, FATHER], colour: 'teal' }] });
    await call('update_tree_layout', { move: [{ person_ids: [LIVING], to: { x: 0, y: 0 } }, { person_ids: [FATHER], to: { x: 0, y: 0 } }] });
    await call('update_tree_layout', { order: [{ person_ids: [LIVING] }] });
    return [];
  },

  list_families: async (call) => {
    await call('list_families', {});
    return [];
  },

  search_people: async (call) => {
    await call('search_people', { surname: SURNAME });
    await call('search_people', { given_name: 'Ivan' });
    await call('search_people', { query: 'Ivan' });
    await call('search_people', { birth_year: 1960 }); // direct-query path, no FTS
    await call('search_people', { birth_place: 'Testville' });
    return [];
  },

  get_person: async (call) => {
    await call('get_person', { person_id: LIVING });
    await call('get_person', { person_id: LIVING_TWIN });
    await call('get_person', { person_id: FATHER }); // child is living
    await call('get_person', { person_id: SPOUSE }); // spouse is living
    return [];
  },

  find_research_gaps: async (call) => {
    await call('find_research_gaps', {});
    await call('find_research_gaps', { person_id: LIVING });
    await call('find_research_gaps', { person_id: SPOUSE });
    return [];
  },

  search_record_archives: async (call) => {
    vi.stubGlobal('fetch', async () => { throw new Error('offline in tests'); });
    await call('search_record_archives', { query: 'Exampleson Testville 1925' });
    return [];
  },

  search_web: async (call) => {
    const res = await call('search_web', { queries: ['Exampleson'], person_id: LIVING });
    expect(res.isError).toBe(true);
    expect(res.text).toBe(REFUSAL);
    return [];
  },

  get_research_links: async (call) => {
    await call('get_research_links', { person_id: LIVING });
    await call('get_research_links', { person_id: FATHER });
    await call('get_research_links', {});
    return [];
  },

  start_thread: async (call) => {
    const res = await call('start_thread', { title: 'Parents of the person', person_id: LIVING });
    expect(res.isError).toBe(true);
    expect(res.text).toBe(REFUSAL);
    await call('start_thread', { title: 'Parents of Karl Exampleson', person_id: FATHER });
    return [];
  },

  save_source: async (call) => {
    const res = await call('save_source', {
      title: 'Parish register, Testville, 1960',
      url: 'https://example.org/records/living-1',
      excerpt: 'A child was baptised in Testville in 1960, parents unknown',
      person_ids: [LIVING],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toBe(REFUSAL);
    const ok = await call('save_source', {
      title: 'Parish register, Testville, 1925',
      url: 'https://example.org/records/living-2',
      excerpt: 'Karl, son of Jozef Exampleson, baptised in Testville in 1925',
      person_ids: [FATHER],
    });
    expect(ok.isError).toBe(false);
    return [];
  },

  log_search: async (call) => {
    const res = await call('log_search', { person_id: LIVING, searches: [{ source: 'archive', query: 'Ivan', outcome: 'found' }] });
    expect(res.isError).toBe(true);
    expect(res.text).toBe(REFUSAL);
    const ok = await call('log_search', { person_id: FATHER, searches: [{ source: 'archive', query: 'Karl Exampleson', outcome: 'found' }] });
    expect(ok.isError).toBe(false);
    await call('list_research', { person_id: FATHER });
    return [];
  },

  add_facts: async (call) => {
    const { sourceId } = await baseline(call);
    const res = await call('add_facts', {
      source_id: sourceId,
      facts: [{ type: 'name', value: 'Ivan', confidence: 'low', person_id: LIVING }],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toBe(REFUSAL);
    return [];
  },

  build_factsheet: async (call) => {
    const { sourceId } = await baseline(call);
    await lookAlikeFactsheet(call, sourceId, true);
    return [];
  },

  save_family_group: async (call) => {
    const res = await call('save_family_group', {
      source: {
        title: 'Revision list, Testville, 1850',
        url: `https://example.org/records/${Math.random().toString(36).slice(2)}`,
        excerpt: 'Household 3: Ivan 12, son of Karl Exampleson, born 1960 in the register copy',
      },
      people: [{ ref: 'a', title: 'Ivan b. 1960 (look-alike)', facts: [{ type: 'name', value: 'Ivan', confidence: 'low' }, { type: 'birth_date', value: '1960', confidence: 'low' }] }],
      links: [],
    });
    expect(res.isError).toBe(false);
    expect(res.data.lookAlikes[0].matches.some((m: { personId: string; living?: boolean }) => m.personId === LIVING && m.living === true)).toBe(true);
    return [];
  },

  get_factsheet: async (call) => {
    const { sourceId } = await baseline(call);
    const id = await lookAlikeFactsheet(call, sourceId);
    const res = await call('get_factsheet', { factsheet_id: id });
    expect(res.data.duplicates.some((d: { personId: string }) => d.personId === LIVING)).toBe(true);
    // The explanation of a living match names fields, never values or a name.
    const living = res.data.duplicates.find((d: { personId: string }) => d.personId === LIVING);
    expect(living.living).toBe(true);
    expect(Object.keys(living).sort()).toEqual(['contradicts', 'living', 'matched', 'matchedFields', 'missing', 'personId', 'score']);
    for (const field of [...living.matched, ...living.contradicts, ...living.missing]) expect(field).toMatch(/^[a-z_]+$/);
    expect(JSON.stringify(living)).not.toMatch(/1960|Ivan/);
    return [];
  },

  link_factsheets: async (call) => {
    const { sourceId } = await baseline(call);
    const a = await lookAlikeFactsheet(call, sourceId);
    const b = await lookAlikeFactsheet(call, sourceId);
    await call('link_factsheets', { from_factsheet_id: a, to_factsheet_id: b, relationship: 'sibling', confidence: 'low' });
    return [];
  },

  propose_relationship: async (call) => {
    const { threadId } = await baseline(call);
    const res = await call('propose_relationship', {
      person1_id: FATHER,
      person2_id: LIVING,
      relationship: 'parent_child',
      evidence: 'A register entry lists the father and a child born in 1960.',
      confidence: 0.6,
      thread_id: threadId,
    });
    const detail = await call('get_factsheet', { factsheet_id: res.data.factsheetId });
    expect(detail.data.title).toContain(LIVING); // the id stands in for the name
    // The thread timeline is read back by the app and by get_thread, so it is checked in the database.
    const events = await mcp.familyDb.all<{ reason: string | null }>(sql`SELECT reason FROM research_thread_events WHERE thread_id = ${threadId}`);
    expect(events.some((e) => e.reason?.includes(LIVING))).toBe(true);
    expect(events.every((e) => !e.reason?.includes(SURNAME))).toBe(true);
    await call('list_research', {});
    await call('list_research', { person_id: FATHER });
    return [];
  },

  accept_relationship: async (call) => {
    const proposal = await call('propose_relationship', {
      person1_id: SPOUSE, person2_id: LIVING_TWIN, relationship: 'partner', evidence: 'Named together in one register entry.', confidence: 0.6,
    });
    const res = await call('accept_relationship', { factsheet_id: proposal.data.factsheetId, reason: 'The user asked for it.' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('may be living');
    return [];
  },

  list_research: async (call) => {
    const { sourceId } = await baseline(call);
    await lookAlikeFactsheet(call, sourceId);
    await call('list_research', {});
    await call('list_research', { person_id: FATHER });
    const res = await call('list_research', { person_id: LIVING });
    expect(res.isError).toBe(true);
    expect(res.text).toBe(REFUSAL);
    return [];
  },

  get_research_brief: async (call) => {
    const { threadId, sourceId } = await baseline(call);
    await lookAlikeFactsheet(call, sourceId);
    await call('log_search', { person_id: FATHER, searches: [{ source: 'archive', source_label: 'Testville State Archive', query: 'Karl Exampleson', outcome: 'negative', notes: 'Nothing.' }] });
    const father = await call('get_research_brief', { person_id: FATHER }); // child and spouse are living
    expect(father.data.relatives).toContainEqual({ id: LIVING, relationship: 'child', living: true });
    await call('get_research_brief', { person_id: SPOUSE }); // spouse of a living person
    await call('get_research_brief', { thread_id: threadId });
    // A living person's own factsheet, thread and tag never reach the brief.
    await mcp.familyDb.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES ('t-live-brief', 'Seeded live', 'active', ${LIVING}, 'u-alice', ${NOW}, ${NOW})`);
    await call('get_research_brief', {});
    for (const args of [{ person_id: LIVING }, { person_id: LIVING_TWIN }, { thread_id: 't-live-brief' }]) {
      const res = await call('get_research_brief', args);
      expect(res.isError).toBe(true);
      expect(res.text).toBe(REFUSAL);
    }
    return [];
  },

  get_source: async (call) => {
    const { sourceId } = await baseline(call);
    // A tag on a living person (the connector refuses to write one, the app can).
    await mcp.familyDb.run(sql`INSERT INTO research_item_persons (research_item_id, person_id) VALUES (${sourceId}, ${LIVING})`);
    const res = await call('get_source', { source_id: sourceId });
    expect(res.data.persons).toContainEqual({ id: LIVING, name: 'Living person', living: true });
    return [];
  },

  update_source_notes: async (call) => {
    const { sourceId } = await baseline(call);
    await call('update_source_notes', { source_id: sourceId, notes: 'Reads clearly.' });
    await call('get_source', { source_id: sourceId });
    return [];
  },

  update_source: async (call) => {
    const { sourceId } = await baseline(call);
    await call('update_source', { source_id: sourceId, source_kind: 'primary' });
    await call('get_source', { source_id: sourceId });
    return [];
  },

  set_candidates: async (call) => {
    const { threadId, sourceId } = await baseline(call);
    const sheet = await lookAlikeFactsheet(call, sourceId);
    const res = await call('set_candidates', { thread_id: threadId, role: 'parent', candidates: [{ factsheet_id: sheet, status: 'likely', reason: 'Same birth year.' }] });
    expect(res.isError).toBe(false);
    // Candidates are factsheets: a tree person's id is not one.
    const person = await call('set_candidates', { thread_id: threadId, role: 'parent', candidates: [{ factsheet_id: LIVING, status: 'open' }] });
    expect(person.isError).toBe(true);
    await call('get_thread', { thread_id: threadId });
    return [];
  },

  compare_candidates: async (call) => {
    const { threadId, sourceId } = await baseline(call);
    const sheet = await lookAlikeFactsheet(call, sourceId);
    await call('set_candidates', { thread_id: threadId, role: 'parent', candidates: [{ factsheet_id: sheet, status: 'open' }] });
    for (const target of [LIVING, LIVING_TWIN]) {
      const res = await call('compare_candidates', { thread_id: threadId, role: 'parent', target_person_id: target });
      expect(res.data.target).toEqual({ personId: target, living: true });
      expect(res.data.candidates[0].dateChecks.every((d: { verdict: string }) => d.verdict === 'unknown')).toBe(true);
    }
    // A thread seeded with a living person: the default target is shown as an id only.
    const seeded = crypto.randomUUID();
    await mcp.familyDb.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES (${seeded}, 'Question about a relative', 'active', ${LIVING}, 'u-alice', ${NOW}, ${NOW})`);
    await call('set_candidates', { thread_id: seeded, role: 'parent', candidates: [{ factsheet_id: sheet, status: 'open' }] });
    const res = await call('compare_candidates', { thread_id: seeded, role: 'parent' });
    expect(res.data.target).toEqual({ personId: LIVING, living: true });
    await call('compare_candidates', { thread_id: threadId, role: 'parent', target_person_id: FATHER });
    return [];
  },

  review_factsheet: async (call) => {
    const { sourceId } = await baseline(call);
    const sheet = await lookAlikeFactsheet(call, sourceId);
    await call('review_factsheet', { factsheet_id: sheet });
    // A factsheet tied to the living person: an id only.
    const facts = await call('add_facts', { source_id: sourceId, facts: [{ type: 'birth_date', value: '1960', confidence: 'low' }] }, { echoesInput: true });
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = ${LIVING} WHERE id = ${facts.data.factIds[0]}`);
    const tied = await call('build_factsheet', { title: `Ivan ${SURNAME}`, fact_ids: facts.data.factIds }, { echoesInput: true });
    const review = await call('review_factsheet', { factsheet_id: tied.data.factsheetId });
    expect(review.data.blocking.map((i: { code: string }) => i.code)).toEqual(['linked_to_living_person']);
    const ready = await call('build_factsheet', { factsheet_id: tied.data.factsheetId, ready: true });
    expect(ready.isError).toBe(true);
    await call('build_factsheet', { factsheet_id: sheet, check_only: true });
    return [];
  },

  suggest_links: async (call) => {
    const { sourceId } = await baseline(call);
    const facts = await call('add_facts', {
      source_id: sourceId,
      facts: [{ type: 'given_name', value: 'Ivan', confidence: 'low' }, { type: 'surname', value: SURNAME, confidence: 'low' }],
    }, { echoesInput: true });
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = ${LIVING} WHERE id IN (${facts.data.factIds[0]}, ${facts.data.factIds[1]})`);
    const living = await call('build_factsheet', { title: 'Ivan (b. 1960)', fact_ids: facts.data.factIds }, { echoesInput: true });
    const rel = await call('add_facts', { source_id: sourceId, facts: [{ type: 'parent_name', value: `Ivan ${SURNAME}`, confidence: 'low' }] }, { echoesInput: true });
    const child = await call('build_factsheet', { title: 'A child', fact_ids: rel.data.factIds }, { echoesInput: true });
    const res = await call('suggest_links', { factsheet_id: child.data.factsheetId });
    expect(res.data.suggestions.find((x: { factsheetId: string }) => x.factsheetId === living.data.factsheetId)).toMatchObject({ title: 'Living person', living: true });
    const refused = await call('suggest_links', { factsheet_id: living.data.factsheetId });
    expect(refused.isError).toBe(true);
    return [];
  },

  get_family_group: async (call) => {
    const { sourceId } = await baseline(call);
    const a = await lookAlikeFactsheet(call, sourceId);
    const facts = await call('add_facts', { source_id: sourceId, facts: [{ type: 'birth_date', value: '1960', confidence: 'low' }] }, { echoesInput: true });
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = ${LIVING} WHERE id = ${facts.data.factIds[0]}`);
    const b = await call('build_factsheet', { title: `Ivan ${SURNAME}`, fact_ids: facts.data.factIds }, { echoesInput: true });
    await call('link_factsheets', { from_factsheet_id: a, to_factsheet_id: b.data.factsheetId, relationship: 'parent_child', confidence: 'low' });
    const res = await call('get_family_group', { factsheet_id: a });
    expect(res.data.promotable).toBe(false);
    return [];
  },

  export_report: async (call) => {
    const { threadId, sourceId } = await baseline(call);
    const sheet = await lookAlikeFactsheet(call, sourceId);
    await call('set_candidates', { thread_id: threadId, role: 'parent', candidates: [{ factsheet_id: sheet, status: 'rejected', reason: 'Too young.' }] });
    await call('export_report', { thread_id: threadId });
    // A thread seeded with the living person, and a factsheet tied to them.
    const seeded = crypto.randomUUID();
    await mcp.familyDb.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES (${seeded}, 'Question about a relative', 'active', ${LIVING}, 'u-alice', ${NOW}, ${NOW})`);
    const facts = await call('add_facts', { source_id: sourceId, facts: [{ type: 'birth_date', value: '1960', confidence: 'low' }] }, { echoesInput: true });
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = ${LIVING} WHERE id = ${facts.data.factIds[0]}`);
    const tied = await call('build_factsheet', { title: `Ivan ${SURNAME}`, fact_ids: facts.data.factIds, thread_id: seeded }, { echoesInput: true });
    await call('set_candidates', { thread_id: seeded, role: 'parent', candidates: [{ factsheet_id: tied.data.factsheetId, status: 'rejected', reason: 'Same name only.' }] });
    const res = await call('export_report', { thread_id: seeded });
    expect(res.data.markdown).toContain(`Living person (${LIVING})`);
    return [];
  },

  get_thread: async (call) => {
    const id = crypto.randomUUID();
    await mcp.familyDb.run(sql`INSERT INTO research_threads (id, title, status, seed_person_id, created_by, created_at, updated_at) VALUES (${id}, 'Question about a relative', 'active', ${LIVING}, 'u-alice', ${NOW}, ${NOW})`);
    const res = await call('get_thread', { thread_id: id });
    expect(res.data.seedPerson).toEqual({ id: LIVING, name: 'Living person', living: true });
    const { threadId } = await baseline(call);
    await call('get_thread', { thread_id: threadId });
    return [];
  },

  update_thread: async (call) => {
    const { threadId } = await baseline(call);
    await call('update_thread', { thread_id: threadId, summary: 'Checked the parish register.' });
    await call('update_thread', { thread_id: threadId, status: 'resolved', reason: 'Baptism found in the register.' });
    await call('get_thread', { thread_id: threadId });
    return [];
  },

  update_facts: async (call) => {
    const { sourceId, threadId } = await baseline(call);
    const facts = await call('add_facts', {
      source_id: sourceId,
      facts: [{ type: 'birth_place', value: 'Testville', confidence: 'low' }, { type: 'birth_place', value: 'Testburg', confidence: 'low' }],
    }, { echoesInput: true });
    const [a, b] = facts.data.factIds as string[];
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = ${LIVING} WHERE id = ${b}`);
    const refused = await call('update_facts', { changes: [{ fact_id: b, confidence: 'high' }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain(REFUSAL);
    const ok = await call('update_facts', { thread_id: threadId, changes: [{ fact_id: a, value: 'Testburg', reason: 'The register says Testburg.' }] }, { echoesInput: true });
    expect(ok.isError).toBe(false);
    // A fact about a living person: its value is withheld in what get_source shows.
    const src = await call('get_source', { source_id: sourceId });
    expect(src.data.facts.find((f: { id: string }) => f.id === b).value).toBeNull();
    return [];
  },

  resolve_conflict: async (call) => {
    const { sourceId } = await baseline(call);
    const facts = await call('add_facts', {
      source_id: sourceId,
      facts: [{ type: 'birth_date', value: '1925', confidence: 'low' }, { type: 'birth_date', value: '1926', confidence: 'low' }],
    }, { echoesInput: true });
    const sheet = await call('build_factsheet', { title: 'Karl b. 1925', fact_ids: facts.data.factIds });
    await call('resolve_conflict', {
      factsheet_id: sheet.data.factsheetId, accept_fact_id: facts.data.factIds[0], reject_fact_ids: [facts.data.factIds[1]],
      reason: 'The register entry gives 1925.',
    });
    await call('get_factsheet', { factsheet_id: sheet.data.factsheetId });
    return [];
  },

  unlink_factsheets: async (call) => {
    const { sourceId } = await baseline(call);
    const a = await lookAlikeFactsheet(call, sourceId);
    const b = await lookAlikeFactsheet(call, sourceId);
    const link = await call('link_factsheets', { from_factsheet_id: a, to_factsheet_id: b, relationship: 'sibling', confidence: 'low' });
    await call('unlink_factsheets', { link_id: link.data.linkId, reason: 'Not siblings after all.' });
    await call('get_factsheet', { factsheet_id: a });
    return [];
  },

  dismiss_factsheet: async (call) => {
    const { sourceId } = await baseline(call);
    const id = await lookAlikeFactsheet(call, sourceId);
    await call('dismiss_factsheet', { factsheet_id: id, reason: 'A look-alike of someone else.' });
    await call('get_factsheet', { factsheet_id: id });
    return [];
  },

  create_family: async (call) => {
    const res = await call('create_family', { name: 'Brand new tree' });
    expect(res.isError).toBe(false);
    return [];
  },

  import_gedcom: async (call) => {
    const preview = await call('import_gedcom', { mode: 'preview', text: LOOK_ALIKE_GEDCOM });
    expect(preview.isError).toBe(false);
    const dup = preview.data.probableDuplicates.listed.find((d: { personId: string }) => d.personId === LIVING);
    expect(dup, 'the living person is listed as a probable duplicate').toBeDefined();
    expect(dup).toMatchObject({ living: true });
    expect(dup.givenName).toBeUndefined();
    expect(dup.surname).toBeUndefined();
    const commit = await call('import_gedcom', { mode: 'commit', text: LOOK_ALIKE_GEDCOM, hash: preview.data.hash, allow_non_empty: true });
    expect(commit.isError).toBe(false);
    await call('undo_batch', { batch_id: commit.data.batchId });
    return [];
  },

  undo_batch: async (call) => {
    const preview = await call('import_gedcom', { mode: 'preview', text: LOOK_ALIKE_GEDCOM });
    const commit = await call('import_gedcom', { mode: 'commit', text: LOOK_ALIKE_GEDCOM, hash: preview.data.hash, allow_non_empty: true });
    const fam = (await mcp.familyDb.all<{ id: string }>(sql`SELECT id FROM families WHERE id IN (SELECT row_id FROM change_batch_items WHERE batch_id = ${commit.data.batchId} AND table_name = 'families')`))[0];
    // A living person from the tree attached as a child of an imported family blocks the undo; the answer names ids only.
    await mcp.familyDb.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('ch-undo-block', ${fam.id}, ${LIVING_TWIN}, ${NOW})`);
    const blocked = await call('undo_batch', { batch_id: commit.data.batchId });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toContain('children');
    await mcp.familyDb.run(sql`DELETE FROM children WHERE id = 'ch-undo-block'`);
    const undone = await call('undo_batch', { batch_id: commit.data.batchId });
    expect(undone.isError).toBe(false);
    return [];
  },

  update_person: async (call) => {
    const common = { person_id: LIVING_TWIN, reason: 'The user gave this.', user_supplied: true, notes: 'A note.' };
    const refused = await call('update_person', { ...common, version: 1 });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('user_named_person');
    const ok = await call('update_person', { ...common, version: 1, user_named_person: true });
    expect(ok.isError).toBe(false);
    expect(Object.keys(ok.data).sort()).toEqual(['batchId', 'changed', 'id', 'version']);
    const stale = await call('update_person', { ...common, notes: 'Another.', version: 1, user_named_person: true });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('stale');
    await call('undo_batch', { batch_id: ok.data.batchId });
    return [];
  },

  add_photo: async (call) => {
    // The link is private, so nothing is fetched: these are the answers up to the download.
    const args = { person_id: LIVING, image_url: 'http://127.0.0.1/a.jpg', reason: 'The user gave this.', user_supplied: true };
    const refused = await call('add_photo', args);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('user_named_person');
    const named = await call('add_photo', { ...args, user_named_person: true });
    expect(named.isError).toBe(true);
    expect(named.text).toContain('public website');
    return [];
  },

  merge_people: async (call) => {
    // Two living people: field names and ids only; committing needs user_named_person.
    const preview = await call('merge_people', { keep_id: LIVING, merge_id: LIVING_TWIN, mode: 'preview' });
    expect(preview.isError).toBe(false);
    expect(preview.data.differing.length).toBeGreaterThan(0);
    expect(preview.data.differing.every((d: Record<string, unknown>) => Object.keys(d).join() === 'field')).toBe(true);
    expect(preview.data.keep).toEqual({ id: LIVING, version: expect.any(Number), living: true });
    expect(preview.text).not.toMatch(/1960|1955|Ivan|Petr/);
    const decisions = preview.data.differing.map((d: { field: string }) => ({ field: d.field, keep: 'keep' }));
    const refused = await call('merge_people', { keep_id: LIVING, merge_id: LIVING_TWIN, mode: 'commit', hash: preview.data.hash, decisions });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('user_named_person');
    // A living person with their own relative: refused as ancestor/descendant, ids only.
    const rel = await call('merge_people', { keep_id: LIVING, merge_id: FATHER, mode: 'preview' });
    expect(rel.data.blockers.join(' ')).toContain('ancestor');
    return [];
  },

  promote_factsheet: async (call) => {
    const { sourceId } = await baseline(call);
    // An exact match for a living person, the father included: a strong duplicate.
    const facts = await call('add_facts', {
      source_id: sourceId,
      facts: [
        { type: 'name', value: `Petr ${SURNAME}`, confidence: 'low' },
        { type: 'birth_date', value: '1955', confidence: 'low' },
        { type: 'parent_name', value: 'Karl Exampleson', confidence: 'low' },
        { type: 'birth_place', value: 'Testville', confidence: 'low' },
      ],
    }, { echoesInput: true });
    const sheet = await call('build_factsheet', { title: 'Petr b. 1955, Testville', fact_ids: facts.data.factIds, ready: true });
    const refused = await call('promote_factsheet', {
      factsheet_id: sheet.data.factsheetId, mode: 'create', reason: 'The user asked to add this person to the tree.',
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain(LIVING_TWIN);
    // Merging research into a living person is refused too.
    const merge = await call('promote_factsheet', {
      factsheet_id: sheet.data.factsheetId, mode: 'merge', merge_into_person_id: LIVING,
      reason: 'The user asked to merge this into the tree.',
    });
    expect(merge.isError).toBe(true);
    return [];
  },
};

describe('living people never appear in MCP responses', () => {
  it('has a scenario for every tool tools/list returns, and none for tools that do not exist', async () => {
    const token = await seedToken(mcp, ['research', 'promote', 'tree:edit']);
    const { body } = await rpc(token, 'tools/list');
    const names = (body.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(Object.keys(SCENARIOS).sort()).toEqual(names);
  });

  it.each(Object.keys(SCENARIOS))('%s', async (tool) => {
    const token = await seedToken(mcp, ['research', 'promote', 'tree:edit']);
    const { call, texts } = recorder(token);
    await SCENARIOS[tool](call);
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(text.toLowerCase()).not.toContain(SURNAME.toLowerCase());
  });
});
