import { describe, it, expect, beforeEach } from 'vitest';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import { createThread } from '../threads/create';
import { getThread } from '../threads/queries';
import { getThreadTimeline, recordEvent } from '../threads/events';
import { pauseThread, resumeThread } from '../threads/lifecycle';
import { disputeFact, disputeBlocker, FactDisputeError } from '../facts/dispute';
import { likeContains } from '../like';
import { createFactsheet, listFactsheets } from '../factsheets/queries';
import { createResearchItem, listResearchItems } from '../items/queries';
import { createFact } from '../facts/queries';

const DDL = `
  CREATE TABLE research_threads (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
    seed_person_id TEXT, seed_factsheet_id TEXT, seed_research_item_id TEXT,
    summary TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT
  );
  CREATE TABLE research_thread_events (
    id TEXT PRIMARY KEY, thread_id TEXT, event_type TEXT NOT NULL, actor_id TEXT NOT NULL,
    factsheet_id TEXT, person_id TEXT, research_item_id TEXT, research_fact_id TEXT, source_id TEXT, link_id TEXT,
    reason TEXT, payload_json TEXT, occurred_at TEXT NOT NULL
  );
  CREATE TABLE factsheets (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, entity_type TEXT NOT NULL DEFAULT 'person', status TEXT NOT NULL DEFAULT 'draft',
    notes TEXT, promoted_person_id TEXT, promoted_at TEXT, cluster_promotion_id TEXT, created_thread_id TEXT,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE research_facts (
    id TEXT PRIMARY KEY, person_id TEXT, fact_type TEXT NOT NULL, fact_value TEXT NOT NULL, fact_date_sort INTEGER,
    research_item_id TEXT, source_citation_id TEXT, quote TEXT, factsheet_id TEXT, accepted INTEGER, confidence TEXT NOT NULL DEFAULT 'medium',
    contested INTEGER NOT NULL DEFAULT 0, provenance TEXT NOT NULL DEFAULT 'derived', extraction_method TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE research_items (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT, snippet TEXT, full_text TEXT, excerpt_hash TEXT, locator TEXT, source_kind TEXT, derived_from_item_id TEXT, notes TEXT,
    archived_html_path TEXT, screenshot_path TEXT, archived_at TEXT, promoted_source_id TEXT,
    provider_id TEXT, provider_record_id TEXT, status TEXT NOT NULL DEFAULT 'collected', discovery_method TEXT NOT NULL,
    search_query TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE research_item_persons (research_item_id TEXT NOT NULL, person_id TEXT NOT NULL);
  CREATE TABLE search_attempts (id TEXT PRIMARY KEY, thread_id TEXT, research_item_id TEXT, person_id TEXT);
  CREATE TABLE persons (id TEXT PRIMARY KEY, deleted_at TEXT);
`;

let db: TestCentralDb;
beforeEach(() => {
  db = createTestCentralDb();
  (db.$client as unknown as { ['exec']: (s: string) => void })['exec'](DDL);
});
const d = () => db as any;

describe('recordEvent', () => {
  it('stores an event with no thread and bumps nothing', async () => {
    const id = await recordEvent(d(), { eventType: 'note_added', actorId: 'u1', researchFactId: 'f1', reason: 'why', payload: { kind: 'fact_corrected' } });
    const rows = (db.$client as any).prepare('SELECT thread_id, reason, payload_json FROM research_thread_events WHERE id = ?').all(id);
    expect(rows).toEqual([{ thread_id: null, reason: 'why', payload_json: '{"kind":"fact_corrected"}' }]);
  });

  it('bumps the updated_at of its thread', async () => {
    const t = await createThread(d(), { title: 'T', createdBy: 'u1' });
    (db.$client as any).prepare('UPDATE research_threads SET updated_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', t.id);
    await recordEvent(d(), { threadId: t.id, eventType: 'note_added', actorId: 'u1' });
    expect((await getThread(d(), t.id))!.updatedAt > '2000-01-01T00:00:00.000Z').toBe(true);
  });
});

describe('thread lifecycle reasons', () => {
  it('pauseThread and resumeThread keep a reason', async () => {
    const t = await createThread(d(), { title: 'T', createdBy: 'u1' });
    await pauseThread(d(), t.id, 'u1', 'Waiting for a letter');
    await resumeThread(d(), t.id, 'u1', 'Letter arrived');
    await resumeThread(d(), t.id, 'u1');
    const events = await getThreadTimeline(d(), t.id);
    expect(events.map((e) => [e.eventType, e.reason])).toEqual(expect.arrayContaining([
      ['thread_paused', 'Waiting for a letter'], ['note_added', 'Letter arrived'], ['note_added', null],
    ]));
  });
});

describe('disputeFact', () => {
  async function fact(over: Partial<Parameters<typeof createFact>[1]> = {}) {
    return createFact(d(), { factType: 'birth_date', factValue: '1850', provenance: 'user_inference', ...over });
  }

  it('flags the fact and logs a gedcom_disputed event with the reason', async () => {
    const f = await fact({ factsheetId: 'fs1' });
    const res = await disputeFact(d(), { factId: f.id, reason: 'Two registers disagree', actorId: 'u1' });
    expect(res.factsheetId).toBe('fs1');
    const row = (db.$client as any).prepare('SELECT contested FROM research_facts WHERE id = ?').get(f.id);
    expect(row.contested).toBe(1);
    const ev = (db.$client as any).prepare('SELECT event_type, reason, research_fact_id FROM research_thread_events').all();
    expect(ev).toEqual([{ event_type: 'gedcom_disputed', reason: 'Two registers disagree', research_fact_id: f.id }]);
  });

  it('refuses a missing fact, a disputed one and one with unknown confidence', async () => {
    await expect(disputeFact(d(), { factId: 'nope', reason: 'r', actorId: 'u1' })).rejects.toMatchObject({ code: 'not-found' });
    const f = await fact();
    await disputeFact(d(), { factId: f.id, reason: 'r', actorId: 'u1' });
    await expect(disputeFact(d(), { factId: f.id, reason: 'r', actorId: 'u1' })).rejects.toBeInstanceOf(FactDisputeError);
    const u = await fact({ confidence: 'unknown' });
    await expect(disputeFact(d(), { factId: u.id, reason: 'r', actorId: 'u1' })).rejects.toMatchObject({ code: 'confidence-unknown' });
    expect(disputeBlocker({ contested: false, confidence: 'low' })).toBeNull();
  });
});

describe('likeContains', () => {
  it('escapes LIKE wildcards', () => {
    expect(likeContains(' 50%_off\\ ')).toBe('%50\\%\\_off\\\\%');
  });
});

describe('list filters', () => {
  it('listResearchItems matches % and _ literally and searches fact values', async () => {
    const a = await createResearchItem(d(), { title: '100% register', discoveryMethod: 'paste_text', createdBy: 'u1' });
    await createResearchItem(d(), { title: '1000 register', discoveryMethod: 'paste_text', createdBy: 'u1' });
    const c = await createResearchItem(d(), { title: 'Plain', discoveryMethod: 'paste_text', createdBy: 'u1' });
    await createFact(d(), { factType: 'birth_place', factValue: 'Testville', researchItemId: c.id, provenance: 'derived' });
    expect((await listResearchItems(d(), { q: '100%' })).map((i) => i.id)).toEqual([a.id]);
    expect((await listResearchItems(d(), { q: 'testville' })).map((i) => i.id)).toEqual([c.id]);
    expect((await listResearchItems(d(), { q: '_' })).length).toBe(0);
  });

  it('listResearchItems filters by thread and pages', async () => {
    const t = await createThread(d(), { title: 'T', createdBy: 'u1' });
    const a = await createResearchItem(d(), { title: 'A', discoveryMethod: 'paste_text', createdBy: 'u1' });
    await createResearchItem(d(), { title: 'B', discoveryMethod: 'paste_text', createdBy: 'u1' });
    await recordEvent(d(), { threadId: t.id, eventType: 'item_attached', actorId: 'u1', researchItemId: a.id });
    expect((await listResearchItems(d(), { threadId: t.id })).map((i) => i.id)).toEqual([a.id]);
    expect((await listResearchItems(d(), { limit: 1, offset: 1 })).length).toBe(1);
  });

  it('listFactsheets applies status and creator together, thread, text and paging', async () => {
    const t = await createThread(d(), { title: 'T', createdBy: 'u1' });
    const a = await createFactsheet(d(), { title: 'Karl b. 1850', createdBy: 'u1' });
    const b = await createFactsheet(d(), { title: 'Anna', createdBy: 'u2' });
    (db.$client as any).prepare("UPDATE factsheets SET status = 'ready' WHERE id = ?").run(a.id);
    (db.$client as any).prepare('UPDATE factsheets SET created_thread_id = ? WHERE id = ?').run(t.id, b.id);
    await createFact(d(), { factType: 'birth_place', factValue: 'Testville', factsheetId: b.id, provenance: 'user_inference' });
    expect((await listFactsheets(d(), { status: 'ready', createdBy: 'u2' })).length).toBe(0);
    expect((await listFactsheets(d(), { status: 'ready' })).map((f) => f.id)).toEqual([a.id]);
    expect((await listFactsheets(d(), { threadId: t.id })).map((f) => f.id)).toEqual([b.id]);
    expect((await listFactsheets(d(), { q: 'testville' })).map((f) => f.id)).toEqual([b.id]);
    expect((await listFactsheets(d(), { q: 'karl' })).map((f) => f.id)).toEqual([a.id]);
    expect((await listFactsheets(d(), { limit: 1, offset: 1 })).length).toBe(1);
  });
});
