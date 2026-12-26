/** What Claude is told about people marked as not ours, and what it cannot do with them. */
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { rebuildAllSummaries, type Database } from '@ancstra/db';
import { callTool, insertPerson, NOW, seedToken, setupMcpFamily } from './harness';
import { bringBackPeople, ruleOutPeople } from '@/lib/persons/rule-out';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-not-ours-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-ada', given: 'Ada', surname: 'Notourov', sex: 'F', birth: '1880', death: '1950' });
    await insertPerson(db, { id: 'p-ben', given: 'Ben', surname: 'Notourov', birth: '1850', death: '1920' });
    await insertPerson(db, { id: 'p-liv', given: 'Liv', surname: 'Notourov', living: true, birth: '1990' });
    await db.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id IN ('p-ben', 'p-liv')`);
    await rebuildAllSummaries(db as unknown as Database);
    await ruleOutPeople(db, { personIds: ['p-ben', 'p-liv'], reason: 'Ben of another village', actorId: 'u-alice' });
  },
});
let research: string;
let edit: string;
beforeEach(async () => {
  research = await seedToken(mcp, ['research']);
  edit = await seedToken(mcp, ['research', 'tree:edit']);
});

describe('people marked as not ours', () => {
  it('come last in search_people with the reason, without one for a living person', async () => {
    const { data } = await callTool(research, 'search_people', { family: 'f1', query: 'Notourov' });
    expect(data.people[0].id).toBe('p-ada');
    const by = new Map(data.people.map((p: { id: string }) => [p.id, p]));
    expect(by.get('p-ada')).not.toHaveProperty('notOurs');
    expect(by.get('p-ben')).toMatchObject({ notOurs: 'Ben of another village' });
    expect(by.get('p-liv')).toMatchObject({ notOurs: true });
    expect(JSON.stringify(by.get('p-liv'))).not.toContain('village');
  });

  it('say so in get_person', async () => {
    const { data } = await callTool(research, 'get_person', { family: 'f1', person_id: 'p-ben' });
    expect(JSON.stringify(data)).toContain('"notOurs":"Ben of another village"');
  });

  it('cannot be proposed as relatives or confirmed', async () => {
    const proposed = await callTool(research, 'propose_relationship', {
      family: 'f1', person1_id: 'p-ben', person2_id: 'p-ada', relationship: 'parent_child', confidence: 0.6, evidence: 'Same village in 1897.',
    });
    expect(proposed.text).toContain('not ours');
    expect(await mcp.familyDb.all(sql`SELECT id FROM factsheets`)).toEqual([]);
    const [{ version }] = await mcp.familyDb.all<{ version: number }>(sql`SELECT version FROM persons WHERE id = 'p-ben'`);
    const confirmed = await callTool(edit, 'update_person', {
      family: 'f1', person_id: 'p-ben', version, unconfirmed: false, reason: 'The user said so.', user_supplied: true,
    });
    expect(confirmed.isError).toBe(true);
    expect(confirmed.text).toContain('not ours');
  });

  it('a link the user declined is not proposed again', async () => {
    await bringBackPeople(mcp.familyDb, { personIds: ['p-ben'], actorId: 'u-alice' });
    await mcp.familyDb.run(sql`INSERT INTO factsheets (id, title, entity_type, status, created_by, created_at, updated_at) VALUES ('fs-no', 'No', 'family_unit', 'dismissed', 'u-alice', ${NOW}, ${NOW})`);
    await mcp.familyDb.run(sql`INSERT INTO research_facts (id, person_id, fact_type, fact_value, factsheet_id, created_at, updated_at) VALUES ('rf-no', 'p-ben', 'parent_name', 'p-ada', 'fs-no', ${NOW}, ${NOW})`);
    const { text } = await callTool(research, 'propose_relationship', {
      family: 'f1', person1_id: 'p-ben', person2_id: 'p-ada', relationship: 'parent_child', confidence: 0.6, evidence: 'Same village in 1897.',
    });
    expect(text).toContain('already declined');
    expect(text).toContain('fs-no');
  });
});
