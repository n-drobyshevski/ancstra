/**
 * End to end through the real `/api/mcp` route (shared harness in harness.ts).
 */
import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { generateMcpToken } from '@/lib/mcp/tokens';
import { setupMcpFamily, insertPerson, seedToken as seedTokenFor, rpc, callTool } from './harness';

const mcp = setupMcpFamily({
  familyName: 'Nowaks',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-jan', given: 'Jan', surname: 'Nowak', birth: '1850' });
    await insertPerson(db, { id: 'p-ewa', given: 'Ewa', surname: 'Nowak', living: true });
  },
});
const seedToken = (scopes: string[]) => seedTokenFor(mcp, scopes);

describe('/api/mcp', () => {
  it('answers 401 without a valid token', async () => {
    expect((await rpc(null, 'tools/list')).status).toBe(401);
    expect((await rpc(generateMcpToken().token, 'tools/list')).status).toBe(401);
  });

  it('lists the tools', async () => {
    const token = await seedToken(['research']);
    const { status, body } = await rpc(token, 'tools/list');
    expect(status).toBe(200);
    const names = (body.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
    // Every client carries this list in its context, so it has a budget (ADR-023).
    expect(JSON.stringify(body.result.tools).length).toBeLessThan(75_000);
    expect(names).toEqual([
      'accept_relationship', 'add_facts', 'add_photo', 'build_factsheet', 'compare_candidates', 'create_family', 'create_tree_group', 'delete_map_area', 'delete_tree_group', 'dismiss_factsheet', 'export_report', 'find_research_gaps', 'get_factsheet', 'get_family_group', 'get_map', 'get_person', 'get_research_brief', 'get_research_links',
      'get_source', 'get_thread', 'get_tree_layout', 'import_gedcom', 'link_factsheets', 'list_families', 'list_research', 'list_tree_groups', 'log_search', 'look_up_places', 'merge_people', 'preview_place_group', 'promote_factsheet',
      'propose_relationship', 'resolve_conflict', 'review_factsheet', 'save_family_group', 'save_map_area', 'save_source', 'search_people', 'search_record_archives', 'search_web',
      'set_candidates', 'set_map_pins', 'set_tree_group_members', 'start_thread', 'suggest_links', 'undo_batch', 'unlink_factsheets', 'update_facts', 'update_person', 'update_source', 'update_source_notes', 'update_thread', 'update_tree_group', 'update_tree_layout',
    ]);
  });

  it('reads the tree and hides living people', async () => {
    const token = await seedToken(['research']);
    const families = await callTool(token, 'list_families', {});
    expect(families.data.families).toEqual([{ id: 'f1', name: 'Nowaks', role: 'owner' }]);

    const jan = await callTool(token, 'get_person', { person_id: 'p-jan' });
    expect(jan.data.name).toBe('Jan Nowak');
    expect(jan.data.events[0]).toMatchObject({ type: 'birth', date: '1850' });

    const ewa = await callTool(token, 'get_person', { person_id: 'p-ewa' });
    expect(ewa.data).toMatchObject({ id: 'p-ewa', name: 'Living person', living: true });
    expect(ewa.data.events).toBeUndefined();
  });

  it('saves research but refuses facts without a source and promotion without the scope', async () => {
    const token = await seedToken(['research']);
    const thread = await callTool(token, 'start_thread', { title: 'Parents of Jan Nowak', person_id: 'p-jan' });
    expect(thread.isError).toBe(false);

    const source = await callTool(token, 'save_source', {
      title: 'Parish register, Kraków, baptisms 1850',
      url: 'https://example.org/records/1850-12',
      excerpt: 'Jan, son of Piotr Nowak and Anna z Kowalskich, baptised 3 March 1850',
      person_ids: ['p-jan'],
      thread_id: thread.data.threadId,
    });
    expect(source.isError).toBe(false);
    const again = await callTool(token, 'save_source', {
      title: 'same page', url: 'https://example.org/records/1850-12',
      excerpt: 'Jan, son of Piotr Nowak and Anna z Kowalskich, baptised 3 March 1850',
    });
    expect(again.data).toEqual({ sourceId: source.data.sourceId, status: 'exists', alreadySaved: true });

    const orphan = await callTool(token, 'add_facts', {
      source_id: 'nope', facts: [{ type: 'name', value: 'Piotr Nowak', confidence: 'medium' }],
    });
    expect(orphan.isError).toBe(true);

    const facts = await callTool(token, 'add_facts', {
      source_id: source.data.sourceId,
      thread_id: thread.data.threadId,
      facts: [
        { type: 'name', value: 'Piotr Nowak', confidence: 'medium' },
        { type: 'child_name', value: 'Jan Nowak', confidence: 'medium' },
      ],
    });
    expect(facts.data.factIds).toHaveLength(2);

    const sheet = await callTool(token, 'build_factsheet', {
      title: 'Piotr Nowak (father of Jan, fl. 1850)',
      fact_ids: facts.data.factIds,
      ready: true,
      thread_id: thread.data.threadId,
    });
    expect(sheet.isError).toBe(false);

    const detail = await callTool(token, 'get_factsheet', { factsheet_id: sheet.data.factsheetId });
    expect(detail.data.status).toBe('ready');
    expect(detail.data.facts).toHaveLength(2);

    const promote = await callTool(token, 'promote_factsheet', {
      factsheet_id: sheet.data.factsheetId, mode: 'create', reason: 'The user asked to add Piotr to the tree.',
    });
    expect(promote.isError).toBe(true);
    expect(promote.text).toMatch(/promote' scope/);

    const people = await mcp.familyDb.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM persons`);
    expect(people[0].n).toBe(2);
  });

  it('promotes a ready factsheet with the promote scope', async () => {
    const token = await seedToken(['research', 'promote']);
    const source = await callTool(token, 'save_source', {
      title: 'Grave of Maria Wiśniewska', url: 'https://example.org/graves/42', excerpt: 'Maria Wiśniewska, born 1871, died 1940',
    });
    const facts = await callTool(token, 'add_facts', {
      source_id: source.data.sourceId,
      facts: [
        { type: 'name', value: 'Maria Wiśniewska', confidence: 'medium' },
        { type: 'birth_date', value: '1871', confidence: 'medium' },
      ],
    });
    const draft = await callTool(token, 'build_factsheet', { title: 'Maria Wiśniewska (1871-1940)', fact_ids: facts.data.factIds });
    const notReady = await callTool(token, 'promote_factsheet', {
      factsheet_id: draft.data.factsheetId, mode: 'create', reason: 'The user asked to add Maria to the tree.',
    });
    expect(notReady.text).toMatch(/only ready factsheets/);

    await callTool(token, 'build_factsheet', { factsheet_id: draft.data.factsheetId, ready: true });
    const promoted = await callTool(token, 'promote_factsheet', {
      factsheet_id: draft.data.factsheetId, mode: 'create', reason: 'The user asked to add Maria to the tree.',
    });
    expect(promoted.isError).toBe(false);
    expect(promoted.data.personIds).toHaveLength(1);

    const activity = await mcp.central.select().from(centralSchema.activityFeed).all();
    expect(activity.map((a) => a.action)).toEqual(['person_added']);
    expect(JSON.parse(activity[0].metadata ?? '{}')).toMatchObject({ via: 'mcp', tokenId: 'tok-research-promote' });
  });
});
