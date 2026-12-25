/**
 * One research question from start to finish through /api/mcp, with an
 * invented family: who was the father of Pyotr Testov?
 *
 * 1. a question and two candidate factsheets with the same name
 * 2. one page with two records: two save_source calls, one URL
 * 3. facts with quotes; an invented quote is refused
 * 4. two sources that repeat one document count as one
 * 5. one candidate ruled out on dates, with a reason
 * 6. the review finds a mistake, update_facts fixes it, ready succeeds
 * 7. the report holds the rejected candidate and the empty search
 * 8. the tree is untouched, and the living relative's surname appears nowhere
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { refreshSummary } from '@ancstra/db';
import { setupMcpFamily, insertPerson, seedToken, callTool, NOW } from './harness';

const LIVING_SURNAME = 'Zzlivingtestova';

const mcp = setupMcpFamily({
  familyName: 'Testovs',
  tmpPrefix: 'ancstra-mcp-e2e-review-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-pyotr', given: 'Pyotr', surname: 'Testov', birth: '4 May 1880', death: '1950', birthPlace: 'Testovka' });
    await insertPerson(db, { id: 'p-olga', given: 'Olga', surname: LIVING_SURNAME, sex: 'F', living: true, birth: '1955' });
    await db.run(sql`INSERT INTO families (id, partner1_id, relationship_type, created_at, updated_at) VALUES ('fam-pyotr', 'p-pyotr', 'married', ${NOW}, ${NOW})`);
    await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('ch-olga', 'fam-pyotr', 'p-olga', ${NOW})`);
    for (const id of ['p-pyotr', 'p-olga']) await refreshSummary(db, id);
  },
});

const TREE_TABLES = ['persons', 'families', 'children', 'events', 'person_names'] as const;
async function snapshotTree() {
  const out: Record<string, unknown[]> = {};
  for (const t of TREE_TABLES) out[t] = await mcp.familyDb.all(sql.raw(`SELECT * FROM ${t} ORDER BY id`));
  return out;
}

describe('a research question, end to end', () => {
  it('answers who the father was, with evidence, review and a report', async () => {
    const token = await seedToken(mcp, ['research']);
    const texts: string[] = [];
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await callTool(token, name, args);
      texts.push(res.text);
      return res;
    };
    const before = await snapshotTree();

    // 1. The question and what the tree already shows (the living child is an id only).
    const started = await call('start_thread', { title: 'Who was the father of Pyotr Testov?', person_id: 'p-pyotr' });
    const threadId = started.data.threadId as string;
    await call('get_person', { person_id: 'p-pyotr' });
    await call('get_research_brief', { thread_id: threadId });
    await call('search_people', { surname: 'Testov' });

    // 2. One page, two records.
    const page = 'https://archive.example.test/testovka/baptisms-1850';
    const rec1 = await call('save_source', {
      title: 'Testovka parish register, 1850, entry 14', url: page, locator: 'entry 14', source_kind: 'primary', thread_id: threadId,
      excerpt: 'Entry 14. Ivan Testov, born 1850 in Testovka, died 1925; later the father of Pyotr Testov.',
    });
    const rec2 = await call('save_source', {
      title: 'Testovka parish register, 1850, entry 31', url: page, locator: 'entry 31', source_kind: 'primary', thread_id: threadId,
      excerpt: 'Entry 31. Ivan Testov, born 1890 in Testovka, the son of a miller.',
    });
    expect(rec1.data.status).toBe('created');
    expect(rec2.data.status).toBe('added_excerpt');
    expect(rec2.data.sourceId).not.toBe(rec1.data.sourceId);

    // 3. Facts with quotes; an invented quote is refused and nothing is saved.
    const invented = await call('add_facts', {
      source_id: rec1.data.sourceId,
      facts: [{ type: 'birth_place', value: 'Testovka', confidence: 'medium', quote: 'baptised in the church of St Nicholas' }],
    });
    expect(invented.isError).toBe(true);
    expect(invented.text).toContain('not found in source');
    const a = await call('add_facts', {
      source_id: rec1.data.sourceId,
      facts: [
        { type: 'given_name', value: 'Ivan', confidence: 'medium', quote: 'Ivan Testov' },
        { type: 'surname', value: 'Testov', confidence: 'medium', quote: 'Ivan Testov' },
        { type: 'birth_date', value: '1850', confidence: 'medium', quote: 'born 1850 in Testovka' },
        // A slip: the register says 1925.
        { type: 'death_date', value: '1965', confidence: 'medium', quote: 'died 1925' },
      ],
    });
    expect(a.isError).toBe(false);
    const [, , aBirth, aDeath] = a.data.factIds as string[];
    const b = await call('add_facts', {
      source_id: rec2.data.sourceId,
      facts: [
        { type: 'given_name', value: 'Ivan', confidence: 'medium', quote: 'Ivan Testov' },
        { type: 'surname', value: 'Testov', confidence: 'medium', quote: 'Ivan Testov' },
        { type: 'birth_date', value: '1890', confidence: 'medium', quote: 'born 1890' },
      ],
    });
    expect(b.isError).toBe(false);
    const sheetA = (await call('build_factsheet', { title: 'Ivan Testov (b. 1850)', fact_ids: a.data.factIds, thread_id: threadId })).data.factsheetId as string;
    const sheetB = (await call('build_factsheet', { title: 'Ivan Testov (b. 1890)', fact_ids: b.data.factIds, thread_id: threadId })).data.factsheetId as string;

    // 4. A transcription of the same register entry is no second source.
    const copy = await call('save_source', {
      title: 'Testovka baptisms, transcribed', url: 'https://index.example.test/testovka/1850', source_kind: 'derivative', derived_from_source_id: rec1.data.sourceId,
      excerpt: 'Testov, Ivan. Born 1850, Testovka (from the parish register).',
    });
    await call('add_facts', {
      source_id: copy.data.sourceId, facts: [{ type: 'birth_date', value: '1850', confidence: 'medium', factsheet_id: sheetA, quote: 'Born 1850' }],
    });
    const once = await call('get_factsheet', { factsheet_id: sheetA });
    const birthFacts = once.data.facts.filter((f: { type: string }) => f.type === 'birth_date');
    expect(birthFacts).toHaveLength(2);
    expect(birthFacts.every((f: { independentSources: number }) => f.independentSources === 1)).toBe(true);
    const index = await call('save_source', {
      title: 'Index of Testovka births, 1840-1860', url: 'https://other.example.test/births', source_kind: 'derivative',
      excerpt: 'Testov Ivan, abt 1850, Testovka. Index compiled from civil records.',
    });
    await call('add_facts', {
      source_id: index.data.sourceId, facts: [{ type: 'birth_date', value: 'abt 1850', confidence: 'medium', factsheet_id: sheetA, quote: 'abt 1850' }],
    });
    const twice = await call('get_factsheet', { factsheet_id: sheetA });
    expect(twice.data.facts.filter((f: { type: string }) => f.type === 'birth_date').every((f: { independentSources: number }) => f.independentSources === 2)).toBe(true);
    expect(aBirth).toBeTruthy();

    // 5. The dates rule one candidate out; the reason is recorded.
    await call('set_candidates', { thread_id: threadId, role: 'parent', candidates: [{ factsheet_id: sheetA, status: 'open' }, { factsheet_id: sheetB, status: 'open' }] });
    const compared = await call('compare_candidates', { thread_id: threadId, role: 'parent', target_person_id: 'p-pyotr' });
    const verdicts = (id: string) => compared.data.candidates.find((c: { factsheetId: string }) => c.factsheetId === id).dateChecks as Array<{ check: string; verdict: string }>;
    expect(verdicts(sheetB).find((d) => d.check === 'parent_born_before_child')?.verdict).toBe('impossible');
    expect(verdicts(sheetA).some((d) => d.verdict === 'impossible')).toBe(false);
    const ruledOut = await call('set_candidates', {
      thread_id: threadId, role: 'parent',
      candidates: [{ factsheet_id: sheetB, status: 'rejected', reason: 'Born 1890, ten years after Pyotr: impossible as his father.' }, { factsheet_id: sheetA, status: 'likely', reason: 'Born 1850, aged 30 at the birth; register entry 14 names Pyotr.' }],
    });
    expect(ruledOut.isError).toBe(false);

    // 6. The review finds the slip; update_facts fixes it; ready then succeeds.
    const refused = await call('build_factsheet', { factsheet_id: sheetA, ready: true });
    expect(refused.isError).toBe(true);
    const review = await call('review_factsheet', { factsheet_id: sheetA });
    expect(review.data.ready).toBe(false);
    expect(review.data.blocking).toEqual([expect.objectContaining({ code: 'date_age_at_death' })]);
    const fixed = await call('update_facts', { thread_id: threadId, changes: [{ fact_id: aDeath, value: '1925', reason: 'The register entry says 1925; 1965 was a slip.' }] });
    expect(fixed.isError).toBe(false);
    const ready = await call('build_factsheet', { factsheet_id: sheetA, ready: true, thread_id: threadId });
    expect(ready.isError).toBe(false);
    expect(ready.data.status).toBe('ready');
    expect((await call('review_factsheet', { factsheet_id: sheetA })).data.blocking).toEqual([]);

    // 7. The search that found nothing, and the report.
    await call('log_search', {
      thread_id: threadId, person_id: 'p-pyotr', source: 'archive', source_label: 'Testovka parish register 1840-1860', query: 'Testov Ivan',
      outcome: 'negative', notes: 'No second Ivan Testov appears in the baptisms of 1840-1860.',
    });
    await call('update_thread', { thread_id: threadId, summary: 'Pyotr\'s father was Ivan Testov, born 1850 (register entry 14); the Ivan born 1890 is too young.' });
    const report = await call('export_report', { thread_id: threadId });
    expect(report.isError).toBe(false);
    const md: string = report.data.markdown;
    expect(md).toContain('Who was the father of Pyotr Testov?');
    expect(md).toContain('Ivan Testov (b. 1890)');
    expect(md).toContain('Born 1890, ten years after Pyotr');
    expect(md).toContain('No second Ivan Testov appears in the baptisms of 1840-1860.');
    expect(md).toContain('Testovka parish register, 1850, entry 14');
    expect(md).toContain('Reliability: **high**');
    expect(md).toContain('2 independent sources');
    expect(md.length).toBeLessThanOrEqual(30_000);

    // 8. The tree is as it was, and the living relative's surname is in no response.
    expect(await snapshotTree()).toEqual(before);
    expect(texts.length).toBeGreaterThan(20);
    for (const t of texts) expect(t).not.toContain(LIVING_SURNAME);
  });
});
