/**
 * add_facts answers with each fact's id, type and value in the order sent, and
 * accepts the name and sex fact types (sex only as M, F or U).
 */
import { describe, it, expect } from 'vitest';
import { setupMcpFamily, seedToken as seedTokenFor, callTool } from './harness';

const mcp = setupMcpFamily({ familyName: 'Testovas', tmpPrefix: 'ancstra-mcp-facts-', seed: async () => {} });
const seedToken = () => seedTokenFor(mcp, ['research']);

async function source(token: string) {
  const res = await callTool(token, 'save_source', {
    title: 'Testovo parish register',
    url: `https://archive.example.test/${Math.random().toString(36).slice(2)}`,
    excerpt: 'Entry text, long enough to be a real excerpt for this test.',
  });
  return res.data.sourceId as string;
}

describe('add_facts', () => {
  it('returns facts in the order sent, matching factIds', async () => {
    const token = await seedToken();
    const sent = Array.from({ length: 25 }, (_, i) => ({ type: 'other', value: `note ${i}`, confidence: 'low' }));
    const res = await callTool(token, 'add_facts', { source_id: await source(token), facts: sent });
    expect(res.isError).toBe(false);
    expect(res.data.facts.map((f: { value: string }) => f.value)).toEqual(sent.map((f) => f.value));
    expect(res.data.facts.map((f: { id: string }) => f.id)).toEqual(res.data.factIds);
    expect(res.data.facts[0]).toMatchObject({ type: 'other', value: 'note 0' });
  });

  it('accepts given_name, surname and sex facts', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'add_facts', {
      source_id: await source(token),
      facts: [
        { type: 'given_name', value: 'Pyotr Sergeevich', confidence: 'medium' },
        { type: 'surname', value: 'Testov', confidence: 'medium' },
        { type: 'sex', value: 'm', confidence: 'medium' },
      ],
    });
    expect(res.isError).toBe(false);
    expect(res.data.facts.map((f: { type: string; value: string }) => [f.type, f.value])).toEqual([
      ['given_name', 'Pyotr Sergeevich'],
      ['surname', 'Testov'],
      ['sex', 'M'],
    ]);
  });

  it('refuses a sex value that is not M, F or U', async () => {
    const token = await seedToken();
    const res = await callTool(token, 'add_facts', {
      source_id: await source(token),
      facts: [{ type: 'sex', value: 'male', confidence: 'medium' }],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/M, F, U/);
  });
});
