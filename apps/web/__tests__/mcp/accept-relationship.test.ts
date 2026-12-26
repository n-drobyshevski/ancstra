/**
 * accept_relationship adds a proposed relationship to the tree with a change
 * batch; undo_batch puts the families, the child links and the proposal back.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { rebuildAllSummaries, rebuildClosureTable, type Database } from '@ancstra/db';
import { setupMcpFamily, seedToken, callTool, insertPerson, NOW } from './harness';

const PEOPLE = ['dad', 'mum', 'son', 'sis', 'gran', 'aunt'];
const mcp = setupMcpFamily({
  familyName: 'Linkers',
  tmpPrefix: 'ancstra-mcp-accept-',
  seed: async (db) => {
    for (const id of PEOPLE) await insertPerson(db, { id, given: id, surname: 'Testov', birth: '1850', death: '1920' });
    await insertPerson(db, { id: 'liv', given: 'Liv', surname: 'Hiddenova', living: true, birth: '2001' });
  },
});

const all = <T = Record<string, unknown>>(q: string) => mcp.familyDb.all<T>(sql.raw(q));
const run = (q: string) => mcp.familyDb.run(sql.raw(q));
let t = '';

beforeEach(async () => {
  for (const table of ['change_batches', 'research_thread_events', 'research_threads', 'research_facts', 'factsheets', 'relationship_justifications', 'events', 'children', 'families']) {
    await run(table === 'events' ? 'DELETE FROM events WHERE family_id IS NOT NULL' : `DELETE FROM ${table}`);
  }
  await run(`UPDATE persons SET deleted_at = NULL, ruled_out_at = NULL, unconfirmed = 0`);
  t = await seedToken(mcp, ['research', 'tree:edit']);
});

const OLD = '2020-01-01T00:00:00.000Z';
async function family(id: string, partners: [string?, string?], kids: string[] = []) {
  const q = (v?: string) => (v ? `'${v}'` : 'NULL');
  await run(`INSERT INTO families (id, partner1_id, partner2_id, created_at, updated_at) VALUES ('${id}', ${q(partners[0])}, ${q(partners[1])}, '${OLD}', '${OLD}')`);
  for (const kid of kids) await run(`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('${id}-${kid}', '${id}', '${kid}', '${OLD}')`);
}
const derive = async () => {
  await rebuildClosureTable(mcp.familyDb);
  await rebuildAllSummaries(mcp.familyDb as unknown as Database);
};
async function propose(person1: string, person2: string, relationship: string, extra: Record<string, unknown> = {}) {
  const res = await callTool(t, 'propose_relationship', {
    person1_id: person1, person2_id: person2, relationship, confidence: 0.8, evidence: 'Both are named in one register entry.', ...extra,
  });
  expect(res.isError, res.text).toBe(false);
  return res.data.factsheetId as string;
}
const accept = (factsheetId: string, token = t) =>
  callTool(token, 'accept_relationship', { factsheet_id: factsheetId, reason: 'The user asked to add this link.' });
const undo = (batchId: string) => callTool(t, 'undo_batch', { batch_id: batchId });

/** Everything an undo has to bring back, and the derived tables that follow from it. */
const tree = async () => ({
  families: await all(`SELECT * FROM families WHERE deleted_at IS NULL ORDER BY id`),
  children: await all(`SELECT * FROM children ORDER BY id`),
  justifications: await all(`SELECT * FROM relationship_justifications ORDER BY id`),
  paths: await all(`SELECT ancestor_id, descendant_id, depth FROM ancestor_paths ORDER BY 1, 2`),
  counts: await all(`SELECT person_id, spouse_count, parent_count, child_count FROM person_summary ORDER BY 1`),
  proposals: await all(`SELECT id, status, promoted_at FROM factsheets ORDER BY id`),
  facts: await all(`SELECT id, accepted FROM research_facts ORDER BY id`),
});
const parentsOf = async (id: string) =>
  (await all<{ p: string }>(`
    SELECT f.partner1_id AS p FROM children c JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL WHERE c.person_id = '${id}' AND f.partner1_id IS NOT NULL
    UNION SELECT f.partner2_id FROM children c JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL WHERE c.person_id = '${id}' AND f.partner2_id IS NOT NULL`)).map((r) => r.p).sort();

describe('accept_relationship', () => {
  it('links a parent and a child, closes the proposal and logs it', async () => {
    await derive();
    const thread = (await callTool(t, 'start_thread', { title: 'Who was the father of son?' })).data.threadId as string;
    const ask = await propose('dad', 'son', 'parent_child', { thread_id: thread });
    const { data, text, isError } = await accept(ask);
    expect(isError, text).toBe(false);
    expect(data).toMatchObject({
      factsheetId: ask, relationship: 'parent_child', person1Id: 'dad', person2Id: 'son', added: true, newParents: [{ parentId: 'dad', childId: 'son' }],
    });
    expect(await parentsOf('son')).toEqual(['dad']);
    expect(await all(`SELECT depth FROM ancestor_paths WHERE ancestor_id = 'dad' AND descendant_id = 'son'`)).toEqual([{ depth: 1 }]);
    expect(await all(`SELECT status FROM factsheets WHERE id = '${ask}'`)).toEqual([{ status: 'merged' }]);
    expect(await all(`SELECT kind, token_id FROM change_batches WHERE id = '${data.batchId}'`)).toEqual([{ kind: 'relationship', token_id: 'tok-research-tree:edit' }]);

    const feed = await mcp.central.select().from(centralSchema.activityFeed).all();
    const entry = feed.find((a) => a.action === 'relationship_added')!;
    expect(JSON.parse(entry.metadata as string)).toMatchObject({ via: 'mcp', batchId: data.batchId, factsheetId: ask, reason: 'The user asked to add this link.' });

    const again = await accept(ask);
    expect(again.isError).toBe(true);
    expect(again.text).toContain('closed already');

    expect((await undo(data.batchId)).isError).toBe(false);
    const events = await all<{ payload_json: string }>(`SELECT payload_json FROM research_thread_events WHERE thread_id = '${thread}' AND factsheet_id = '${ask}' ORDER BY occurred_at, rowid`);
    expect(events.map((e) => JSON.parse(e.payload_json ?? '{}').kind).filter(Boolean)).toEqual(['relationship_accepted', 'relationship_reopened']);
  });

  it('keeps the unconfirmed mark', async () => {
    await run(`UPDATE persons SET unconfirmed = 1 WHERE id = 'son'`);
    await derive();
    expect((await accept(await propose('dad', 'son', 'parent_child'))).isError).toBe(false);
    expect(await all(`SELECT unconfirmed FROM persons WHERE id = 'son'`)).toEqual([{ unconfirmed: 1 }]);
  });

  it('names everybody who got a parent: a new sibling shares them', async () => {
    await family('f-p', ['dad', 'mum'], ['son']);
    await derive();
    const { data } = await accept(await propose('son', 'sis', 'sibling'));
    expect(data.newParents).toEqual(expect.arrayContaining([{ parentId: 'dad', childId: 'sis' }, { parentId: 'mum', childId: 'sis' }]));
    expect(data.newParents).toHaveLength(2);
  });

  it('says when the tree had the link already, and still closes the proposal', async () => {
    await derive();
    const ask = await propose('dad', 'son', 'parent_child');
    await family('f-d', ['dad'], ['son']);
    await derive();
    const { data } = await accept(ask);
    expect(data).toMatchObject({ added: false, newParents: [] });
    const undone = await undo(data.batchId);
    expect(undone.isError, undone.text).toBe(false);
    expect(await parentsOf('son')).toEqual(['dad']);
    expect(await all(`SELECT status FROM factsheets WHERE id = '${ask}'`)).toEqual([{ status: 'draft' }]);
  });

  it('needs the tree:edit scope and an editor role', async () => {
    await derive();
    const ask = await propose('dad', 'son', 'parent_child');
    const noScope = await accept(ask, await seedToken(mcp, ['research']));
    expect(noScope.isError).toBe(true);
    await mcp.central.update(centralSchema.familyMembers).set({ role: 'viewer' }).run();
    expect((await accept(ask)).isError).toBe(true);
    expect(await parentsOf('son')).toEqual([]);
    await mcp.central.update(centralSchema.familyMembers).set({ role: 'editor' }).run();
    expect((await accept(ask)).isError).toBe(false);
  });

  it('refuses, and changes nothing, when it cannot or may not add the link', async () => {
    await family('f-p', ['dad', 'mum'], ['son']);
    await derive();
    const cases: Array<[string, string]> = [
      [await propose('gran', 'son', 'parent_child'), 'parents'],
      [await propose('son', 'dad', 'parent_child'), 'descendant'],
    ];
    const declined = await propose('gran', 'dad', 'parent_child');
    await run(`UPDATE factsheets SET status = 'dismissed' WHERE id = '${declined}'`);
    cases.push([declined, 'declined']);
    const notOurs = await propose('aunt', 'mum', 'sibling');
    await run(`UPDATE persons SET ruled_out_at = '${NOW}' WHERE id = 'aunt'`);
    cases.push([notOurs, 'no longer in the tree'], ['nope', 'No relationship proposal']);

    const before = await tree();
    for (const [id, why] of cases) {
      const res = await accept(id);
      expect(res.isError, why).toBe(true);
      expect(res.text).toContain(why);
    }
    expect(await tree()).toEqual(before);
    expect(await all('SELECT id FROM change_batches')).toEqual([]);
  });

  it('leaves links that touch a living person to the inbox', async () => {
    await family('f-p', ['dad', 'liv'], ['son']);
    await derive();
    const direct = await propose('gran', 'liv', 'parent_child');
    const through = await propose('son', 'sis', 'sibling'); // would make the living person a parent of sis
    const before = await tree();
    for (const id of [direct, through]) {
      const res = await accept(id);
      expect(res.isError).toBe(true);
      expect(res.text).toContain('may be living');
      expect(res.text).not.toContain('Hiddenova');
    }
    expect(await tree()).toEqual(before);
  });
});

describe('undo of an accepted relationship', () => {
  const setups: Record<string, { seed: () => Promise<void>; ask: [string, string, string] }> = {
    'a first parent': { seed: async () => {}, ask: ['dad', 'son', 'parent_child'] },
    'a second parent in the free place': { seed: () => family('f-m', ['mum'], ['son']), ask: ['dad', 'son', 'parent_child'] },
    'a second parent for one of two siblings, who moves to a new family': {
      seed: async () => {
        await family('f-m', ['mum'], ['son', 'sis']);
        await run(`INSERT INTO relationship_justifications (id, child_link_id, justification_text, author_id, created_at, updated_at) VALUES ('j1', 'f-m-son', 'Baptism', 'u-alice', '${OLD}', '${OLD}')`);
      },
      ask: ['dad', 'son', 'parent_child'],
    },
    'a parent for one of two siblings without parents': { seed: () => family('f-0', [], ['son', 'sis']), ask: ['dad', 'son', 'parent_child'] },
    'the last sibling to get the shared parent, which drops the parentless family': {
      seed: async () => { await family('f-0', [], ['son', 'sis']); await family('f-d', ['dad'], ['sis']); },
      ask: ['dad', 'son', 'parent_child'],
    },
    'partners with a child each knew alone': {
      seed: async () => { await family('f-d', ['dad'], ['son']); await family('f-m', ['mum'], ['son', 'sis']); },
      ask: ['dad', 'mum', 'partner'],
    },
    'partners without children': { seed: async () => {}, ask: ['dad', 'mum', 'partner'] },
    'siblings nobody knew the parents of': { seed: async () => {}, ask: ['son', 'sis', 'sibling'] },
    'a sibling who shares the parents': { seed: () => family('f-p', ['dad', 'mum'], ['son']), ask: ['son', 'sis', 'sibling'] },
  };

  for (const [name, { seed, ask }] of Object.entries(setups)) {
    it(`puts everything back: ${name}`, async () => {
      await seed();
      await derive();
      const sheet = await propose(...ask);
      const before = await tree();
      const { data, isError, text } = await accept(sheet);
      expect(isError, text).toBe(false);
      expect(data.added).toBe(true);
      const accepted = await tree();
      expect(accepted).not.toEqual(before);
      // The derived tables after accepting are what a full rebuild gives, and so they are after the undo.
      await derive();
      expect((await tree()).paths).toEqual(accepted.paths);

      const undone = await undo(data.batchId);
      expect(undone.isError, undone.text).toBe(false);
      expect(await tree()).toEqual(before);
      expect((await undo(data.batchId)).text).toContain('already undone');
      expect((await accept(sheet)).isError).toBe(false); // the proposal is open again
    });
  }

  it('takes two parents back one after the other, the last one first', async () => {
    await derive();
    const [first, second] = [await propose('dad', 'son', 'parent_child'), await propose('mum', 'son', 'parent_child')];
    const before = await tree();
    const a = await accept(first);
    await new Promise((r) => setTimeout(r, 5));
    const b = await accept(second);
    expect(await parentsOf('son')).toEqual(['dad', 'mum']);

    const tooEarly = await undo(a.data.batchId);
    expect(tooEarly.isError).toBe(true);
    expect(tooEarly.text).toContain('nothing was changed');
    expect(await parentsOf('son')).toEqual(['dad', 'mum']);

    expect((await undo(b.data.batchId)).isError).toBe(false);
    expect(await parentsOf('son')).toEqual(['dad']);
    const last = await undo(a.data.batchId);
    expect(last.isError, last.text).toBe(false);
    expect(await tree()).toEqual(before);
  });

  it('refuses when the family grew, got an event or lost somebody since', async () => {
    const later = new Date(Date.now() + 60_000).toISOString();
    const changes: Record<string, string> = {
      'child link': `INSERT INTO children (id, family_id, person_id, created_at) VALUES ('late', 'f-m', 'aunt', '${later}')`,
      event: `INSERT INTO events (id, event_type, family_id, created_at, updated_at) VALUES ('late', 'marriage', 'f-m', '${later}', '${later}')`,
      'left the tree': `UPDATE persons SET deleted_at = '${later}' WHERE id = 'mum'`,
      'changed after': `UPDATE families SET updated_at = '${later}' WHERE id = 'f-m'`,
    };
    await family('f-m', ['mum'], ['son']);
    await derive();
    const { data } = await accept(await propose('dad', 'son', 'parent_child')); // fills the free place in f-m
    for (const [why, change] of Object.entries(changes)) {
      const kept = await all(`SELECT updated_at FROM families WHERE id = 'f-m'`);
      await run(change);
      const before = await tree();
      const res = await undo(data.batchId);
      expect(res.isError, why).toBe(true);
      expect(res.text).toContain(why);
      expect(await tree()).toEqual(before);
      await run(`DELETE FROM children WHERE id = 'late'`);
      await run(`DELETE FROM events WHERE id = 'late'`);
      await run(`UPDATE persons SET deleted_at = NULL WHERE id = 'mum'`);
      await run(`UPDATE families SET updated_at = '${kept[0]!.updated_at}' WHERE id = 'f-m'`);
    }
    expect((await undo(data.batchId)).isError).toBe(false);
  });
});
