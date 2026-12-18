/** Shared conflict rules as Claude sees them through get_factsheet and list_research. */
import { describe, it, expect } from 'vitest';
import { setupMcpFamily, seedToken as seedTokenFor, callTool } from './harness';

const mcp = setupMcpFamily({ familyName: 'Testovas', tmpPrefix: 'ancstra-mcp-conflicts-' });

/** `ready` is only for factsheets without unresolved conflicts: build_factsheet refuses ready otherwise. */
async function sheetWith(token: string, facts: Array<{ type: string; value: string }>, ready = true) {
  const source = await callTool(token, 'save_source', {
    title: 'Parish register, Testville',
    url: `https://example.org/records/${Math.random().toString(36).slice(2)}`,
    excerpt: 'Entry text, long enough to be a real excerpt for this test.',
  });
  const added = await callTool(token, 'add_facts', {
    source_id: source.data.sourceId,
    facts: facts.map((f) => ({ ...f, confidence: 'medium' })),
  });
  const sheet = await callTool(token, 'build_factsheet', { title: 'Jan Testov', fact_ids: added.data.factIds, ready });
  return sheet.data.factsheetId as string;
}

describe('conflict rules through MCP', () => {
  it('two parents and "1903" with "abt 1903" are not conflicts, and the compatible pair is shown', async () => {
    const token = await seedTokenFor(mcp, ['research']);
    const id = await sheetWith(token, [
      { type: 'name', value: 'Jan Testov' },
      { type: 'parent_name', value: 'Pavel Testov' },
      { type: 'parent_name', value: 'Anna Testova' },
      { type: 'birth_date', value: '1903' },
      { type: 'birth_date', value: 'abt 1903' },
    ]);
    const { data } = await callTool(token, 'get_factsheet', { factsheet_id: id });
    expect(data.conflicts).toEqual([]);
    expect(data.compatible.map((c: { type: string }) => c.type)).toEqual(['birth_date']);
    expect(data.promotable).toBe(true);
    expect(data.facts.map((f: { value: string }) => f.value)).toContain('abt 1903');

    const list = await callTool(token, 'list_research', {});
    expect(list.data.factsheets.find((f: { id: string }) => f.id === id).conflicts).toBe(0);
  });

  it('three parents and different years still block promotion', async () => {
    const token = await seedTokenFor(mcp, ['research']);
    const id = await sheetWith(token, [
      { type: 'parent_name', value: 'Pavel Testov' },
      { type: 'parent_name', value: 'Anna Testova' },
      { type: 'parent_name', value: 'Nikolai Testov' },
      { type: 'birth_date', value: '1903' },
      { type: 'birth_date', value: '1911' },
    ], false);
    const { data } = await callTool(token, 'get_factsheet', { factsheet_id: id });
    expect(data.conflicts.map((c: { type: string }) => c.type).sort()).toEqual(['birth_date', 'parent_name']);
    expect(data.promotable).toBe(false);
    const list = await callTool(token, 'list_research', {});
    expect(list.data.factsheets.find((f: { id: string }) => f.id === id).conflicts).toBe(2);
  });
});
