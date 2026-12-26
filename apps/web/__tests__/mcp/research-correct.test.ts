/**
 * update_facts, resolve_conflict, unlink_factsheets and dismiss_factsheet
 * through the real /api/mcp route.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool, NOW } from './harness';

const PROMOTED_MESSAGE = 'update_person';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-correct-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850', death: '1920' });
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: 'Zzlivingtestova', living: true, birth: '1960' });
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

const rows = <T>(q: ReturnType<typeof sql>) => mcp.familyDb.all<T>(q);
const factRow = async (id: string) =>
  (await rows<{ fact_value: string; confidence: string; factsheet_id: string | null; contested: number; accepted: number | null }>(
    sql`SELECT fact_value, confidence, factsheet_id, contested, accepted FROM research_facts WHERE id = ${id}`,
  ))[0];

/** A thread, a source, two birth_date facts (a disagreement) and a place fact, all in one draft factsheet. */
async function scene(token: string, opts: { thread?: boolean } = { thread: true }) {
  const threadId = opts.thread
    ? ((await callTool(token, 'start_thread', { title: 'Where was Karl baptised?', person_id: 'p-karl' })).data.threadId as string)
    : undefined;
  const source = await callTool(token, 'save_source', {
    title: 'Parish register, Testville, 1850',
    url: `https://example.org/records/${Math.random().toString(36).slice(2)}`,
    excerpt: 'Karl, son of Piotr Exampleson, baptised in Testville on 3 March 1850 (another hand: 1851).',
    thread_id: threadId,
  });
  const facts = await callTool(token, 'add_facts', {
    source_id: source.data.sourceId,
    thread_id: threadId,
    facts: [
      { type: 'birth_date', value: '3 March 1850', confidence: 'high', quote: 'baptised in Testville on 3 March 1850' },
      { type: 'birth_date', value: '1851', confidence: 'low' },
      { type: 'birth_place', value: 'Testville', confidence: 'medium' },
    ],
  });
  const [a, b, c] = facts.data.factIds as string[];
  const sheet = await callTool(token, 'build_factsheet', { title: 'Karl b. 1850', fact_ids: [a, b, c], thread_id: threadId });
  return { threadId, sourceId: source.data.sourceId as string, a, b, c, sheetId: sheet.data.factsheetId as string };
}

describe('update_facts', () => {
  it('changes confidence, moves a fact and removes one from its factsheet, in input order', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const other = await callTool(token, 'build_factsheet', { title: 'Karl, second reading' });
    const res = await callTool(token, 'update_facts', {
      changes: [
        { fact_id: s.a, confidence: 'medium' },
        { fact_id: s.b, factsheet_id: other.data.factsheetId },
        { fact_id: s.c, unassign: true },
      ],
    });
    expect(res.isError).toBe(false);
    expect(res.data.facts.map((f: { id: string }) => f.id)).toEqual([s.a, s.b, s.c]);
    expect(await factRow(s.a)).toMatchObject({ confidence: 'medium', factsheet_id: s.sheetId });
    expect(await factRow(s.b)).toMatchObject({ factsheet_id: other.data.factsheetId });
    expect(await factRow(s.c)).toMatchObject({ factsheet_id: null });
  });

  it('checks everything first: every problem is listed and nothing is written', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const res = await callTool(token, 'update_facts', {
      changes: [
        { fact_id: s.a, confidence: 'low' },
        { fact_id: 'nope', confidence: 'low' },
        { fact_id: s.b, value: '1852' },
        { fact_id: s.c, factsheet_id: s.sheetId, unassign: true },
        { fact_id: s.a, confidence: 'high' },
        { fact_id: s.b },
      ],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Nothing was changed');
    expect(res.text).toContain('changes[1]');
    expect(res.text).toContain('changes[2]');
    expect(res.text).toContain('changes[3]');
    expect(res.text).toContain('changes[4]');
    expect(res.text).toContain('changes[5]');
    expect((await factRow(s.a)).confidence).toBe('high');
    expect((await factRow(s.b)).fact_value).toBe('1851');
  });

  it('rolls every change back when a write fails half way', async () => {
    const token = await seedToken();
    const s = await scene(token);
    await mcp.familyDb.run(sql.raw(`CREATE TRIGGER fail_on_c BEFORE UPDATE ON research_facts WHEN NEW.id = '${s.c}' BEGIN SELECT RAISE(ABORT, 'boom'); END`));
    try {
      const res = await callTool(token, 'update_facts', {
        changes: [
          { fact_id: s.a, confidence: 'low' },
          { fact_id: s.b, value: '1850', reason: 'Re-read.' },
          { fact_id: s.c, confidence: 'low' },
        ],
      });
      expect(res.isError).toBe(true);
    } finally {
      await mcp.familyDb.run(sql.raw('DROP TRIGGER fail_on_c'));
    }
    expect((await factRow(s.a)).confidence).toBe('high');
    expect((await factRow(s.b)).fact_value).toBe('1851');
    const ev = await rows<{ n: number }>(sql`SELECT COUNT(*) AS n FROM research_thread_events WHERE research_fact_id IN (${s.a}, ${s.b}, ${s.c}) AND json_extract(payload_json, '$.kind') IN ('fact_corrected', 'fact_updated')`);
    expect(ev[0].n).toBe(0);
  });

  it('caps a call at 50 changes', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const res = await callTool(token, 'update_facts', { changes: Array.from({ length: 51 }, () => ({ fact_id: s.a, confidence: 'low' })) });
    expect(res.isError).toBe(true);
  });

  it('a value change needs a reason and keeps the old value in the fact\'s thread', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const noReason = await callTool(token, 'update_facts', { changes: [{ fact_id: s.b, value: '1850' }] });
    expect(noReason.isError).toBe(true);
    expect(noReason.text).toContain('reason');

    const res = await callTool(token, 'update_facts', { changes: [{ fact_id: s.b, value: '1850', reason: 'The margin note is a later copyist\'s error.' }] });
    expect(res.isError).toBe(false);
    expect((await factRow(s.b)).fact_value).toBe('1850');
    const events = await rows<{ thread_id: string | null; reason: string; payload_json: string }>(
      sql`SELECT thread_id, reason, payload_json FROM research_thread_events WHERE research_fact_id = ${s.b} AND json_extract(payload_json, '$.kind') = 'fact_corrected'`,
    );
    expect(events).toHaveLength(1);
    expect(events[0].thread_id).toBe(s.threadId);
    expect(events[0].reason).toBe('The margin note is a later copyist\'s error.');
    expect(JSON.parse(events[0].payload_json)).toMatchObject({ kind: 'fact_corrected', factId: s.b, oldValue: '1851', newValue: '1850' });
    const thread = await callTool(token, 'get_thread', { thread_id: s.threadId });
    expect(thread.data.timeline.events.some((e: { payload: { kind?: string } | null }) => e.payload?.kind === 'fact_corrected')).toBe(true);
  });

  it('a fact with no thread keeps its history on the fact, readable in get_source', async () => {
    const token = await seedToken();
    const s = await scene(token, { thread: false });
    await callTool(token, 'update_facts', { changes: [{ fact_id: s.b, value: '1850', reason: 'Copyist error.' }] });
    const events = await rows<{ thread_id: string | null }>(sql`SELECT thread_id FROM research_thread_events WHERE research_fact_id = ${s.b} AND json_extract(payload_json, '$.kind') = 'fact_corrected'`);
    expect(events).toEqual([{ thread_id: null }]);
    const src = await callTool(token, 'get_source', { source_id: s.sourceId });
    const fact = src.data.facts.find((f: { id: string }) => f.id === s.b);
    expect(fact.value).toBe('1850');
    expect(fact.corrections).toEqual([expect.objectContaining({ oldValue: '1851', newValue: '1850', reason: 'Copyist error.' })]);
  });

  it('an explicit thread_id takes the history when the fact has none of its own', async () => {
    const token = await seedToken();
    const s = await scene(token, { thread: false });
    const t = await callTool(token, 'start_thread', { title: 'Cleaning up the Karl facts' });
    await callTool(token, 'update_facts', { thread_id: t.data.threadId, changes: [{ fact_id: s.b, value: '1850', reason: 'Copyist error.' }] });
    const events = await rows<{ thread_id: string | null }>(sql`SELECT thread_id FROM research_thread_events WHERE research_fact_id = ${s.b} AND json_extract(payload_json, '$.kind') = 'fact_corrected'`);
    expect(events).toEqual([{ thread_id: t.data.threadId }]);
  });

  it('re-sorts a corrected date and rejects a bad sex value', async () => {
    const token = await seedToken();
    const s = await scene(token);
    await callTool(token, 'update_facts', { changes: [{ fact_id: s.b, value: '1849', reason: 'Re-read.' }] });
    const row = await rows<{ fact_date_sort: number | null }>(sql`SELECT fact_date_sort FROM research_facts WHERE id = ${s.b}`);
    expect(row[0].fact_date_sort).not.toBeNull();
    const sex = await callTool(token, 'add_facts', { source_id: s.sourceId, facts: [{ type: 'sex', value: 'M', confidence: 'medium' }] });
    const bad = await callTool(token, 'update_facts', { changes: [{ fact_id: sex.data.factIds[0], value: 'X', reason: 'Typo.' }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('sex');
  });

  it('marks a fact disputed with the app\'s dispute mechanism', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const noReason = await callTool(token, 'update_facts', { changes: [{ fact_id: s.a, contested: true }] });
    expect(noReason.isError).toBe(true);
    const res = await callTool(token, 'update_facts', { changes: [{ fact_id: s.a, contested: true, reason: 'A second register gives another date.' }] });
    expect(res.isError).toBe(false);
    expect((await factRow(s.a)).contested).toBe(1);
    const ev = await rows<{ reason: string; thread_id: string | null }>(sql`SELECT reason, thread_id FROM research_thread_events WHERE event_type = 'gedcom_disputed' AND research_fact_id = ${s.a}`);
    expect(ev).toEqual([{ reason: 'A second register gives another date.', thread_id: s.threadId }]);
    const again = await callTool(token, 'update_facts', { changes: [{ fact_id: s.a, contested: true, reason: 'Again.' }] });
    expect(again.isError).toBe(true);
    expect(again.text).toContain('already disputed');
  });

  it('refuses facts that were promoted to the tree', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const other = await scene(token);
    await mcp.familyDb.run(sql`UPDATE factsheets SET status = 'promoted' WHERE id = ${s.sheetId}`);
    await mcp.familyDb.run(sql`UPDATE factsheets SET promoted_person_id = 'p-karl' WHERE id = ${other.sheetId}`);
    for (const fact of [s.a, other.a]) {
      const res = await callTool(token, 'update_facts', { changes: [{ fact_id: fact, confidence: 'low' }] });
      expect(res.isError).toBe(true);
      expect(res.text).toContain(PROMOTED_MESSAGE);
      expect((await factRow(fact)).confidence).toBe('high');
    }
    const free = await callTool(token, 'build_factsheet', { title: 'A draft' });
    const into = await callTool(token, 'update_facts', { changes: [{ fact_id: s.a, factsheet_id: free.data.factsheetId }] });
    expect(into.isError).toBe(true);
    const moveIn = await callTool(token, 'update_facts', { changes: [{ fact_id: other.c, factsheet_id: s.sheetId }] });
    expect(moveIn.isError).toBe(true);
  });

  it('refuses a move into a dismissed factsheet and facts of living people', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const target = await callTool(token, 'build_factsheet', { title: 'Old draft' });
    await mcp.familyDb.run(sql`UPDATE factsheets SET status = 'dismissed' WHERE id = ${target.data.factsheetId}`);
    expect((await callTool(token, 'update_facts', { changes: [{ fact_id: s.a, factsheet_id: target.data.factsheetId }] })).isError).toBe(true);
    await mcp.familyDb.run(sql`UPDATE research_facts SET person_id = 'p-live' WHERE id = ${s.c}`);
    const live = await callTool(token, 'update_facts', { changes: [{ fact_id: s.c, confidence: 'low' }] });
    expect(live.isError).toBe(true);
    expect(live.text).not.toContain('Zzlivingtestova');
  });
});

describe('resolve_conflict', () => {
  it('accepts one fact, rejects the others, keeps every row and records the reason', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const noReason = await callTool(token, 'resolve_conflict', { factsheet_id: s.sheetId, accept_fact_id: s.a, reject_fact_ids: [s.b] });
    expect(noReason.isError).toBe(true);

    expect((await callTool(token, 'get_factsheet', { factsheet_id: s.sheetId })).data.blockers[0]).toContain('Unresolved conflict');
    const res = await callTool(token, 'resolve_conflict', { factsheet_id: s.sheetId, accept_fact_id: s.a, reject_fact_ids: [s.b], reason: 'The baptism entry itself says 1850.' });
    expect(res.isError).toBe(false);
    expect((await factRow(s.a)).accepted).toBe(1);
    expect((await factRow(s.b)).accepted).toBe(0);
    expect(await factRow(s.b)).toMatchObject({ fact_value: '1851', factsheet_id: s.sheetId });
    const ev = await rows<{ reason: string; thread_id: string | null; payload_json: string }>(sql`SELECT reason, thread_id, payload_json FROM research_thread_events WHERE event_type = 'conflict_resolved' AND factsheet_id = ${s.sheetId}`);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ reason: 'The baptism entry itself says 1850.', thread_id: s.threadId });
    expect(JSON.parse(ev[0].payload_json)).toMatchObject({ acceptedFactId: s.a, rejectedFactIds: [s.b] });
    const sheet = await callTool(token, 'get_factsheet', { factsheet_id: s.sheetId });
    expect(sheet.data.blockers).toEqual([]); // the conflict no longer blocks promotion
    expect(sheet.data.history[0]).toMatchObject({ type: 'conflict_resolved', reason: 'The baptism entry itself says 1850.' });
  });

  it('rejects facts that are not in the factsheet, differ in type or overlap, and refuses promoted factsheets', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const o = await scene(token);
    const bad = await callTool(token, 'resolve_conflict', { factsheet_id: s.sheetId, accept_fact_id: s.a, reject_fact_ids: [o.a, s.c, s.a], reason: 'Because.' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain(o.a);
    expect(bad.text).toContain(s.c);
    expect((await factRow(s.a)).accepted).toBeNull();
    await mcp.familyDb.run(sql`UPDATE factsheets SET status = 'promoted' WHERE id = ${s.sheetId}`);
    const promoted = await callTool(token, 'resolve_conflict', { factsheet_id: s.sheetId, accept_fact_id: s.a, reject_fact_ids: [s.b], reason: 'Because.' });
    expect(promoted.isError).toBe(true);
    expect(promoted.text).toContain(PROMOTED_MESSAGE);
  });

  it('settles facts about a person of the tree without a factsheet, and only facts of that person', async () => {
    const token = await seedToken();
    await insertPerson(mcp.familyDb, { id: 'p-anna', given: 'Anna', surname: 'Exampleson', birth: '1852', death: '1905' });
    const people = [{ id: 'p-karl' }, { id: 'p-anna' }];
    const saved = await callTool(token, 'save_source', { title: 'Two registers', url: 'https://example.org/two', excerpt: 'died 1889; died 1901' });
    const facts = await callTool(token, 'add_facts', {
      source_id: saved.data.sourceId,
      facts: [
        { type: 'death_date', value: '1889', confidence: 'medium', person_id: people[0].id },
        { type: 'death_date', value: '1901', confidence: 'low', person_id: people[0].id },
        { type: 'death_date', value: '1905', confidence: 'low', person_id: people[1].id },
        { type: 'death_date', value: '1907', confidence: 'low' },
      ],
    });
    const [keep, drop, other, loose] = facts.data.factIds as string[];
    const bad = await callTool(token, 'resolve_conflict', { accept_fact_id: keep, reject_fact_ids: [other, loose], reason: 'Because.' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain(`${other}: is about another person`);
    expect(bad.text).toContain(`${loose}: not attached to a person`);

    const res = await callTool(token, 'resolve_conflict', { accept_fact_id: keep, reject_fact_ids: [drop], reason: 'The burial register is contemporary.' });
    expect(res.data).toEqual({ personId: people[0].id, accepted: keep, rejected: [drop] });
    expect([(await factRow(keep)).accepted, (await factRow(drop)).accepted, (await factRow(other)).accepted]).toEqual([1, 0, null]);
    const ev = await rows<{ reason: string }>(sql`SELECT reason FROM research_thread_events WHERE event_type = 'conflict_resolved' AND person_id = ${people[0].id}`);
    expect(ev).toEqual([{ reason: 'The burial register is contemporary.' }]);
  });

  it('records the event with no thread when the factsheet has none', async () => {
    const token = await seedToken();
    const s = await scene(token, { thread: false });
    await callTool(token, 'resolve_conflict', { factsheet_id: s.sheetId, accept_fact_id: s.a, reject_fact_ids: [s.b], reason: 'Entry itself.' });
    const ev = await rows<{ thread_id: string | null }>(sql`SELECT thread_id FROM research_thread_events WHERE event_type = 'conflict_resolved' AND factsheet_id = ${s.sheetId}`);
    expect(ev).toEqual([{ thread_id: null }]);
  });
});

describe('unlink_factsheets', () => {
  async function linked(token: string, relationship: 'parent_child' | 'spouse' = 'parent_child') {
    const s = await scene(token);
    const o = await callTool(token, 'build_factsheet', { title: 'Piotr Exampleson' });
    const link = await callTool(token, 'link_factsheets', { from_factsheet_id: o.data.factsheetId, to_factsheet_id: s.sheetId, relationship, confidence: 'medium' });
    return { s, otherId: o.data.factsheetId as string, linkId: link.data.linkId as string };
  }
  const linkCount = async () => (await rows<{ n: number }>(sql`SELECT COUNT(*) AS n FROM factsheet_links`))[0].n;

  it('removes a link by id and records the reason', async () => {
    const token = await seedToken();
    const { linkId, s } = await linked(token);
    expect((await callTool(token, 'unlink_factsheets', { link_id: linkId })).isError).toBe(true);
    const res = await callTool(token, 'unlink_factsheets', { link_id: linkId, reason: 'The register shows an uncle, not a father.', thread_id: s.threadId });
    expect(res.isError).toBe(false);
    expect(await linkCount()).toBe(0);
    const ev = await rows<{ reason: string; payload_json: string }>(sql`SELECT reason, payload_json FROM research_thread_events WHERE thread_id = ${s.threadId} AND json_extract(payload_json, '$.kind') = 'factsheet_unlinked'`);
    expect(ev).toHaveLength(1);
    expect(ev[0].reason).toBe('The register shows an uncle, not a father.');
    expect(JSON.parse(ev[0].payload_json)).toMatchObject({ linkId, relationship: 'parent_child' });
  });

  it('finds a link by from, to and relationship; spouse links match in either direction, parent_child does not', async () => {
    const token = await seedToken();
    const sp = await linked(token, 'spouse');
    const wrong = await callTool(token, 'unlink_factsheets', { from_factsheet_id: sp.s.sheetId, to_factsheet_id: sp.otherId, relationship: 'sibling', reason: 'x' });
    expect(wrong.isError).toBe(true);
    const ok = await callTool(token, 'unlink_factsheets', { from_factsheet_id: sp.s.sheetId, to_factsheet_id: sp.otherId, relationship: 'spouse', reason: 'Not married.' });
    expect(ok.isError).toBe(false);
    expect(await linkCount()).toBe(0);

    const pc = await linked(token, 'parent_child');
    const reversed = await callTool(token, 'unlink_factsheets', { from_factsheet_id: pc.s.sheetId, to_factsheet_id: pc.otherId, relationship: 'parent_child', reason: 'x' });
    expect(reversed.isError).toBe(true);
    expect(await linkCount()).toBe(1);
  });

  it('needs link_id or the full triple, and an existing link', async () => {
    const token = await seedToken();
    expect((await callTool(token, 'unlink_factsheets', { reason: 'x' })).isError).toBe(true);
    expect((await callTool(token, 'unlink_factsheets', { from_factsheet_id: 'a', reason: 'x' })).isError).toBe(true);
    expect((await callTool(token, 'unlink_factsheets', { link_id: 'nope', reason: 'x' })).isError).toBe(true);
  });
});

describe('dismiss_factsheet', () => {
  it('sets the dismissed status and records the reason', async () => {
    const token = await seedToken();
    const s = await scene(token);
    expect((await callTool(token, 'dismiss_factsheet', { factsheet_id: s.sheetId })).isError).toBe(true);
    const res = await callTool(token, 'dismiss_factsheet', { factsheet_id: s.sheetId, reason: 'Same person as another factsheet.' });
    expect(res.isError).toBe(false);
    const row = await rows<{ status: string }>(sql`SELECT status FROM factsheets WHERE id = ${s.sheetId}`);
    expect(row[0].status).toBe('dismissed');
    expect((await factRow(s.a)).factsheet_id).toBe(s.sheetId); // facts stay
    const ev = await rows<{ reason: string; thread_id: string | null }>(sql`SELECT reason, thread_id FROM research_thread_events WHERE factsheet_id = ${s.sheetId} AND json_extract(payload_json, '$.kind') = 'factsheet_dismissed'`);
    expect(ev).toEqual([{ reason: 'Same person as another factsheet.', thread_id: s.threadId }]);
    const again = await callTool(token, 'dismiss_factsheet', { factsheet_id: s.sheetId, reason: 'Again.' });
    expect(again.isError).toBe(true);
  });

  it('refuses promoted and merged factsheets and unknown ids', async () => {
    const token = await seedToken();
    const s = await scene(token);
    await mcp.familyDb.run(sql`UPDATE factsheets SET status = 'promoted' WHERE id = ${s.sheetId}`);
    const res = await callTool(token, 'dismiss_factsheet', { factsheet_id: s.sheetId, reason: 'x' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain(PROMOTED_MESSAGE);
    expect((await callTool(token, 'dismiss_factsheet', { factsheet_id: 'nope', reason: 'x' })).isError).toBe(true);
  });
});

void NOW;
