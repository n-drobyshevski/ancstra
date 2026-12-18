/** export_report: structure, the reliability rule, the size cap, living people. */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, callTool } from './harness';
import { reliabilityOf, REPORT_MAX_CHARS } from '@/lib/mcp/tools/report';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-report-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850', death: '1920', birthPlace: 'Testville' });
  },
});
const seedToken = () => seedTokenFor(mcp, ['research']);

describe('reliabilityOf', () => {
  it('is worked out from counts', () => {
    expect(reliabilityOf(0, 0, 0)).toBe('low');
    expect(reliabilityOf(3, 1, 1)).toBe('low');
    expect(reliabilityOf(1, 0, 0)).toBe('medium');
    expect(reliabilityOf(1, 1, 0)).toBe('high');
    expect(reliabilityOf(2, 0, 0)).toBe('high');
  });
});

describe('export_report', () => {
  it('has every section, states the rule and uses only what is stored', async () => {
    const token = await seedToken();
    const thread = await callTool(token, 'start_thread', { title: 'Where was Karl born?', person_id: 'p-karl' });
    const res = await callTool(token, 'export_report', { thread_id: thread.data.threadId });
    expect(res.isError).toBe(false);
    const md: string = res.data.markdown;
    for (const h of ['## Question', '## Answer', '## Evidence', '## Rejected candidates', '## Searches without a result', '## Open issues', '## Next steps']) expect(md).toContain(h);
    expect(md).toContain('Karl Exampleson (p-karl)');
    expect(md).toContain('Reliability: **low**');
    expect(md).toContain('Reliability is worked out from counts');
    expect(md).toContain('Not yet searched:');
    expect((await callTool(token, 'export_report', { thread_id: 'nope' })).isError).toBe(true);
  });

  it('is cut with a note when it is too long, keeping the rule', async () => {
    const token = await seedToken();
    const thread = await callTool(token, 'start_thread', { title: 'Where was Karl born?', person_id: 'p-karl' });
    const src = await callTool(token, 'save_source', { title: 'Register', url: 'https://example.org/long', excerpt: 'Karl was born in Testville and lived there all his life, as the register says.' });
    const facts = await callTool(token, 'add_facts', {
      source_id: src.data.sourceId,
      facts: Array.from({ length: 50 }, (_, i) => ({ type: 'other', value: `${i} ${'x'.repeat(190)}`, confidence: 'low' })),
    });
    const sheets = [];
    for (let i = 0; i < 4; i++) {
      sheets.push((await callTool(token, 'build_factsheet', { title: `Sheet ${i}`, fact_ids: i === 0 ? facts.data.factIds : [], thread_id: thread.data.threadId })).data.factsheetId);
    }
    // 50 facts of 200 chars with a 300-char quote each in four sheets.
    for (const s of sheets.slice(1)) {
      await mcp.familyDb.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id, research_item_id, quote, created_at, updated_at)
        SELECT id || ${s}, fact_type, fact_value, ${s}, research_item_id, ${'q'.repeat(300)}, created_at, updated_at FROM research_facts WHERE factsheet_id = ${sheets[0]}`);
    }
    const md: string = (await callTool(token, 'export_report', { thread_id: thread.data.threadId })).data.markdown;
    expect(md.length).toBeLessThanOrEqual(REPORT_MAX_CHARS);
    expect(md).toContain('[Report cut:');
    expect(md).toContain('Reliability is worked out from counts');
  });
});
