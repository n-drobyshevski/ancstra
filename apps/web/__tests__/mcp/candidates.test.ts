/**
 * set_candidates and compare_candidates: who might be the parent or spouse of
 * a thread's target, what is ruled out, and what the dates allow.
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool } from './harness';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-candidates-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-anna', given: 'Anna', surname: 'Testova', sex: 'F', birth: '12 May 1880', death: '1950' });
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: 'Zzlivingtestova', living: true, birth: '1960' });
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

let n = 0;
/** A source (several facts may cite it) and a factsheet with the given facts; every fact is medium and unquoted. */
async function sheet(token: string, title: string, facts: Array<[string, string]>) {
  const src = await callTool(token, 'save_source', {
    title: `Register entry for ${title}`,
    url: `https://archive.example.test/c/${++n}`,
    excerpt: `Entry ${n}: ${title}; ${facts.map(([t, v]) => `${t} ${v}`).join('; ')}.`,
    source_kind: 'primary',
  });
  const added = await callTool(token, 'add_facts', {
    source_id: src.data.sourceId,
    facts: facts.map(([type, value]) => ({ type, value, confidence: 'medium' })),
  });
  const built = await callTool(token, 'build_factsheet', { title, fact_ids: added.data.factIds });
  return { id: built.data.factsheetId as string, sourceId: src.data.sourceId as string, factIds: added.data.factIds as string[] };
}

async function thread(token: string, personId = 'p-anna') {
  return (await callTool(token, 'start_thread', { title: 'Who were the parents of Anna?', person_id: personId })).data.threadId as string;
}

const candidateRows = (threadId: string) =>
  mcp.familyDb.all<{ factsheet_id: string; role: string; status: string; reason: string | null }>(
    sql`SELECT factsheet_id, role, status, reason FROM thread_candidates WHERE thread_id = ${threadId} ORDER BY created_at, id`,
  );

describe('set_candidates', () => {
  it('adds candidates, updates their status and logs one event per change', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const a = await sheet(token, 'Ivan Testov (b. 1850)', [['birth_date', '1850'], ['sex', 'M']]);
    const b = await sheet(token, 'Ivan Testov (b. 1851)', [['birth_date', '1851'], ['sex', 'M']]);
    const first = await callTool(token, 'set_candidates', {
      thread_id: t, role: 'parent',
      candidates: [{ factsheet_id: a.id, status: 'open' }, { factsheet_id: b.id, status: 'likely', reason: 'Same village' }],
    });
    expect(first.isError).toBe(false);
    expect(first.data.candidates).toHaveLength(2);
    const again = await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'likely' }] });
    expect(again.isError).toBe(false);
    const rows = await candidateRows(t);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.factsheet_id === a.id)).toMatchObject({ status: 'likely', role: 'parent' });
    const events = await mcp.familyDb.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM research_thread_events WHERE thread_id = ${t} AND json_extract(payload_json, '$.kind') = 'candidate_set'`);
    expect(events[0].n).toBe(3); // two added, one changed
    // An unchanged status writes nothing.
    await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'likely' }] });
    const after = await mcp.familyDb.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM research_thread_events WHERE thread_id = ${t} AND json_extract(payload_json, '$.kind') = 'candidate_set'`);
    expect(after[0].n).toBe(3);
  });

  it('keeps the same factsheet separate per role', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const a = await sheet(token, 'Maria Sidorova', [['birth_date', '1855']]);
    await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'open' }] });
    await callTool(token, 'set_candidates', { thread_id: t, role: 'spouse', candidates: [{ factsheet_id: a.id, status: 'open' }] });
    expect(await candidateRows(t)).toHaveLength(2);
  });

  it('needs a reason to reject, and a reason to re-open; a rejected row is never removed', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const a = await sheet(token, 'Ivan Testov (b. 1850)', [['birth_date', '1850']]);
    const noReason = await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'rejected' }] });
    expect(noReason.isError).toBe(true);
    expect(noReason.text).toContain('candidates[0].reason');
    expect(await candidateRows(t)).toHaveLength(0);

    const rejected = await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'rejected', reason: 'Died before Anna was born.' }] });
    expect(rejected.isError).toBe(false);

    const reopen = await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'open' }] });
    expect(reopen.isError).toBe(true);
    expect(reopen.text).toContain('candidates[0].reason');
    expect((await candidateRows(t))[0]).toMatchObject({ status: 'rejected', reason: 'Died before Anna was born.' });

    // A call that does not mention the rejected candidate leaves it as it was.
    const b = await sheet(token, 'Ivan Testov (b. 1851)', [['birth_date', '1851']]);
    await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: b.id, status: 'open' }] });
    expect((await candidateRows(t)).map((r) => r.status).sort()).toEqual(['open', 'rejected']);

    const reopened = await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'open', reason: 'The death date was a misreading.' }] });
    expect(reopened.isError).toBe(false);
    const row = (await candidateRows(t)).find((r) => r.factsheet_id === a.id)!;
    expect(row).toMatchObject({ status: 'open', reason: 'The death date was a misreading.' });
    const ev = await mcp.familyDb.all<{ payload_json: string }>(sql`SELECT payload_json FROM research_thread_events WHERE thread_id = ${t} AND factsheet_id = ${a.id} ORDER BY occurred_at, id`);
    const kinds = ev.map((e) => JSON.parse(e.payload_json)).filter((p) => p.kind === 'candidate_set').map((p) => `${p.from ?? 'none'}>${p.to}`);
    expect(kinds).toEqual(['none>rejected', 'rejected>open']);
  });

  it('checks everything first and names each problem; nothing is saved', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const a = await sheet(token, 'Ivan Testov (b. 1850)', [['birth_date', '1850']]);
    const res = await callTool(token, 'set_candidates', {
      thread_id: t, role: 'parent',
      candidates: [
        { factsheet_id: a.id, status: 'open' },
        { factsheet_id: 'no-such-sheet', status: 'open' },
        { factsheet_id: a.id, status: 'likely' }, // duplicate of [0]
        { factsheet_id: a.id, status: 'rejected' }, // no reason
      ],
    });
    expect(res.isError).toBe(true);
    for (const at of ['candidates[1]', 'candidates[2]', 'candidates[3]']) expect(res.text).toContain(at);
    expect(await candidateRows(t)).toHaveLength(0);
    expect((await callTool(token, 'set_candidates', { thread_id: 'no-thread', role: 'parent', candidates: [{ factsheet_id: a.id, status: 'open' }] })).isError).toBe(true);
  });
});

describe('compare_candidates', () => {
  async function scene(token: string) {
    const t = await thread(token);
    const target = await sheet(token, 'Anna Testova', [['birth_date', '12 May 1880'], ['sex', 'F'], ['birth_place', 'Testovka']]);
    const good = await sheet(token, 'Ivan Testov (b. 1850)', [['birth_date', '1850'], ['sex', 'M'], ['birth_place', 'Testovka']]);
    const young = await sheet(token, 'Ivan Testov (b. 1885)', [['birth_date', '1885'], ['sex', 'M']]);
    const old = await sheet(token, 'Ivan Testov (b. 1805)', [['birth_date', '1805'], ['sex', 'M']]);
    const dead = await sheet(token, 'Ivan Testov (d. 1870)', [['birth_date', '1840'], ['death_date', '1870'], ['sex', 'M']]);
    const mother = await sheet(token, 'Maria Testova (b. 1815)', [['birth_date', '1815'], ['sex', 'F']]);
    await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [
      { factsheet_id: good.id, status: 'open' }, { factsheet_id: young.id, status: 'open' }, { factsheet_id: old.id, status: 'likely' },
      { factsheet_id: dead.id, status: 'rejected', reason: 'Dead ten years before Anna was born.' }, { factsheet_id: mother.id, status: 'open' },
    ] });
    return { t, target, good, young, old, dead, mother };
  }
  const check = (c: { dateChecks: Array<{ check: string; verdict: string }> }, id: string) => c.dateChecks.find((d) => d.check === id)?.verdict;

  it('tables facts per candidate and marks impossible dates against a target factsheet, without ranking', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const res = await callTool(token, 'compare_candidates', { thread_id: s.t, role: 'parent', target_factsheet_id: s.target.id });
    expect(res.isError).toBe(false);
    expect(res.data.target).toMatchObject({ factsheetId: s.target.id });
    const by = new Map<string, any>(res.data.candidates.map((c: any) => [c.factsheetId, c]));
    expect(res.data.candidates).toHaveLength(5);
    expect(by.get(s.good.id).facts.map((f: any) => f.type).sort()).toEqual(['birth_date', 'birth_place', 'sex']);
    expect(by.get(s.good.id).facts[0]).toEqual(expect.objectContaining({ id: expect.any(String), value: expect.any(String), confidence: 'medium', sourceIds: [expect.any(String)], independentSources: 1 }));
    expect(check(by.get(s.good.id), 'parent_age_at_birth')).toBe('ok');
    expect(check(by.get(s.good.id), 'parent_born_before_child')).toBe('ok');
    expect(check(by.get(s.young.id), 'parent_born_before_child')).toBe('impossible');
    expect(check(by.get(s.old.id), 'parent_age_at_birth')).toBe('impossible'); // 75 at the birth, a father
    expect(check(by.get(s.dead.id), 'parent_alive_at_birth')).toBe('impossible');
    expect(check(by.get(s.mother.id), 'parent_age_at_birth')).toBe('impossible'); // 65, a mother
    expect(by.get(s.dead.id)).toMatchObject({ status: 'rejected', reason: 'Dead ten years before Anna was born.' });
    // No ranking, scoring or "best" anywhere in the answer.
    expect(res.text).not.toMatch(/"(rank|score|best|winner|recommend\w*|preferred)"/i);
    const verdicts = new Set(res.data.candidates.flatMap((c: any) => c.dateChecks.map((d: any) => d.verdict)));
    for (const v of verdicts) expect(['impossible', 'unlikely', 'ok', 'unknown']).toContain(v);
  });

  it('uses the thread\'s person as target by default and reads a tree person\'s dates', async () => {
    const token = await seedToken();
    const s = await scene(token);
    const res = await callTool(token, 'compare_candidates', { thread_id: s.t, role: 'parent' });
    expect(res.isError).toBe(false);
    expect(res.data.target).toMatchObject({ personId: 'p-anna' });
    const by = new Map<string, any>(res.data.candidates.map((c: any) => [c.factsheetId, c]));
    expect(check(by.get(s.good.id), 'parent_age_at_birth')).toBe('ok');
    expect(check(by.get(s.young.id), 'parent_born_before_child')).toBe('impossible');
  });

  it('shows only the id of a living target and uses none of their data', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const good = await sheet(token, 'Ivan Testov (b. 1850)', [['birth_date', '1850'], ['sex', 'M']]);
    await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: good.id, status: 'open' }] });
    const res = await callTool(token, 'compare_candidates', { thread_id: t, role: 'parent', target_person_id: 'p-live' });
    expect(res.isError).toBe(false);
    expect(res.data.target).toEqual({ personId: 'p-live', living: true });
    expect(res.text).not.toContain('Zzlivingtestova');
    expect(res.data.candidates[0].dateChecks.every((d: any) => d.verdict === 'unknown')).toBe(true);
    expect(res.data.candidates[0].contradictions).toEqual([]);
  });

  it('lists contradictions with the target for a possible same person, by the conflict rules', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const target = await sheet(token, 'Anna Testova (A)', [['birth_date', '1880'], ['birth_place', 'Testovka'], ['sex', 'F']]);
    const same = await sheet(token, 'Anna Testova (B)', [['birth_date', 'abt 1881'], ['birth_place', 'д. Testovka'], ['sex', 'F']]);
    const other = await sheet(token, 'Anna Testova (C)', [['birth_date', '1890'], ['birth_place', 'Testovka'], ['sex', 'M']]);
    await callTool(token, 'set_candidates', { thread_id: t, role: 'same_person', candidates: [{ factsheet_id: same.id, status: 'open' }, { factsheet_id: other.id, status: 'open' }] });
    const res = await callTool(token, 'compare_candidates', { thread_id: t, role: 'same_person', target_factsheet_id: target.id });
    const by = new Map<string, any>(res.data.candidates.map((c: any) => [c.factsheetId, c]));
    expect(by.get(same.id).contradictions).toEqual([]); // compatible values do not contradict
    expect(by.get(other.id).contradictions.map((c: any) => c.type).sort()).toEqual(['birth_date', 'sex']);
  });

  it('checks the age at marriage for a spouse candidate', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const target = await sheet(token, 'Pyotr Sidorov', [['birth_date', '1850'], ['marriage_date', '1875'], ['sex', 'M']]);
    const bride = await sheet(token, 'Olga (b. 1865)', [['birth_date', '1865'], ['sex', 'F']]);
    const adult = await sheet(token, 'Olga (b. 1852)', [['birth_date', '1852'], ['sex', 'F']]);
    await callTool(token, 'set_candidates', { thread_id: t, role: 'spouse', candidates: [{ factsheet_id: bride.id, status: 'open' }, { factsheet_id: adult.id, status: 'open' }] });
    const res = await callTool(token, 'compare_candidates', { thread_id: t, role: 'spouse', target_factsheet_id: target.id });
    const by = new Map<string, any>(res.data.candidates.map((c: any) => [c.factsheetId, c]));
    expect(by.get(bride.id).dateChecks.find((d: any) => d.detail.includes('candidate'))).toMatchObject({ check: 'married_before_12', verdict: 'impossible' });
    expect(by.get(adult.id).dateChecks.find((d: any) => d.detail.includes('candidate')).verdict).toBe('ok');
  });

  it('asks for exactly one target, and for a thread with candidates in that role', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const both = await callTool(token, 'compare_candidates', { thread_id: t, role: 'parent', target_factsheet_id: 'x', target_person_id: 'p-anna' });
    expect(both.isError).toBe(true);
    const unknownThread = await callTool(token, 'compare_candidates', { thread_id: 'nope', role: 'parent', target_person_id: 'p-anna' });
    expect(unknownThread.isError).toBe(true);
    const none = await callTool(token, 'compare_candidates', { thread_id: t, role: 'parent' });
    expect(none.isError).toBe(false);
    expect(none.data.candidates).toEqual([]);
  });
});

describe('get_thread', () => {
  it('lists the candidates with status and reason', async () => {
    const token = await seedToken();
    const t = await thread(token);
    const a = await sheet(token, 'Ivan Testov (b. 1850)', [['birth_date', '1850']]);
    await callTool(token, 'set_candidates', { thread_id: t, role: 'parent', candidates: [{ factsheet_id: a.id, status: 'rejected', reason: 'Wrong village.' }] });
    const res = await callTool(token, 'get_thread', { thread_id: t });
    expect(res.data.candidates).toEqual([
      expect.objectContaining({ factsheetId: a.id, title: 'Ivan Testov (b. 1850)', role: 'parent', status: 'rejected', reason: 'Wrong village.' }),
    ]);
  });
});
