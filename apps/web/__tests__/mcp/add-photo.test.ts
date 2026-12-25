/** add_photo through the real /api/mcp route (ADR-021). Only the download is replaced; `fetch-image.test.ts` covers it. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import sharp from 'sharp';
import { eq, sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { setupMcpFamily, insertPerson, seedToken, callTool, rpc, NOW } from './harness';
import { ImageLinkError } from '@/lib/photos/fetch-image';
import { listPersonPhotos, setCaption, setPortrait } from '@/lib/photos/service';

const fetchImage = vi.hoisted(() => vi.fn());
vi.mock('@/lib/photos/fetch-image', async (orig) => ({ ...(await orig<typeof import('@/lib/photos/fetch-image')>()), fetchImage }));
vi.setConfig({ testTimeout: 30_000 });

const SURNAME = 'Zzphototestov';
const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-add-photo-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-ivan', given: 'Ivan', surname: 'Exampleov', birth: '1924', death: '1993' });
    await insertPerson(db, { id: 'p-live', given: 'Petr', surname: SURNAME, living: true });
    await db.run(sql`INSERT INTO research_items (id, title, url, discovery_method, created_by, created_at, updated_at) VALUES ('ri-1', 'Memory page', 'https://example.org/heroes/1', 'manual', 'u-alice', ${NOW}, ${NOW})`);
  },
  beforeEachTest: async ({ familyDb }) => {
    for (const t of ['media_files', 'media_persons', 'media', 'change_batch_items', 'change_batches']) await familyDb.run(sql.raw(`DELETE FROM ${t}`));
  },
});

const picture = (colour: string) => sharp({ create: { width: 390, height: 520, channels: 3, background: colour } }).jpeg().toBuffer();
let token: string;
beforeEach(async () => {
  fetchImage.mockReset().mockResolvedValue(await picture('navy'));
  token = await seedToken(mcp, ['research', 'tree:edit']);
});
const add = (args: Record<string, unknown> = {}) =>
  callTool(token, 'add_photo', { person_id: 'p-ivan', image_url: 'https://example.org/img/%D0%98%D0%B2%D0%B0%D0%BD.jpg', reason: 'Dates and village match.', source_id: 'ri-1', ...args });
const undo = (batchId: string) => callTool(token, 'undo_batch', { batch_id: batchId });
const photosOf = (id: string) => listPersonPhotos(mcp.familyDb, id, { role: 'owner', familyId: 'f1', centralDb: mcp.central as never });
const setRole = (role: 'viewer' | 'editor') => mcp.central.update(centralSchema.familyMembers).set({ role }).run();

describe('add_photo', () => {
  it('stores its own copy with a caption, a change batch and an activity entry', async () => {
    const res = await add({ caption: 'From the memory page' });
    expect(res.data).toEqual({ id: 'p-ivan', photoId: expect.any(String), width: 390, height: 520, batchId: expect.any(String) });
    expect(await photosOf('p-ivan')).toMatchObject([{ id: res.data.photoId, caption: 'From the memory page' }]);
    expect(await mcp.familyDb.all(sql`SELECT file_name FROM media`)).toEqual([{ file_name: 'Иван.jpg' }]);

    const [batch] = await mcp.familyDb.all<{ kind: string; summary: string }>(sql`SELECT kind, summary FROM change_batches`);
    expect(batch.kind).toBe('photo_add');
    expect(batch.summary).toContain('https://example.org/img/');
    const [entry] = await mcp.central.select().from(centralSchema.activityFeed).where(eq(centralSchema.activityFeed.action, 'media_uploaded')).all();
    expect(entry).toMatchObject({ entityId: 'p-ivan', userId: 'u-alice' });
    expect(JSON.parse(entry.metadata!)).toMatchObject({ via: 'mcp', source: 'ri-1', reason: 'Dates and village match.' });

    expect((await callTool(token, 'get_person', { person_id: 'p-ivan' })).data.photoCount).toBe(1);
  });

  it('is announced as a write that reaches the open web', async () => {
    const { body } = await rpc(token, 'tools/list');
    const tool = (body.result.tools as Array<{ name: string; annotations: object }>).find((t) => t.name === 'add_photo')!;
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: true });
  });

  it('does not add the same picture to a person twice', async () => {
    const first = await add();
    const again = await add();
    expect(again.isError).toBe(true);
    expect(again.text).toContain(first.data.photoId);
    fetchImage.mockResolvedValue(await picture('olive'));
    expect((await add()).isError).toBe(false);
    expect(await photosOf('p-ivan')).toHaveLength(2);
  });

  it('refuses, before downloading, what it may not do', async () => {
    for (const [args, message] of [
      [{ source_id: undefined }, 'Say where the photo comes from'],
      [{ source_id: 'nope' }, 'No research item'],
      [{ person_id: 'nope' }, 'No person'],
      [{ person_id: 'p-live' }, 'user_named_person'],
    ] as const) {
      const res = await add(args);
      expect(res.isError).toBe(true);
      expect(res.text).toContain(message);
    }
    await setRole('viewer');
    expect((await add()).text).toContain('Not allowed');
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it('works for an editor, and for a living person the user named, without saying who they are', async () => {
    await setRole('editor');
    const res = await add({ person_id: 'p-live', user_named_person: true, user_supplied: true, source_id: undefined });
    expect(res.isError).toBe(false);
    expect(res.text).not.toContain(SURNAME);
    // Viewers read the feed but may not see the photo: no link to it there.
    const [entry] = await mcp.central.select().from(centralSchema.activityFeed).where(eq(centralSchema.activityFeed.entityId, 'p-live')).all();
    expect(entry.metadata).not.toMatch(/example\.org|village/);
    expect(await photosOf('p-live')).toHaveLength(1);
  });

  it('says why a link did not work, and writes nothing', async () => {
    fetchImage.mockRejectedValue(new ImageLinkError('The site answered 404 instead of the image.'));
    expect((await add()).text).toContain('answered 404');
    fetchImage.mockResolvedValue(Buffer.from('not an image'));
    expect((await add()).text).toContain('Not a readable photo');
    expect(await photosOf('p-ivan')).toEqual([]);
    expect(await mcp.familyDb.all(sql`SELECT id FROM change_batches`)).toEqual([]);
  });
});

describe('undo_batch of a photo', () => {
  it('deletes the photo once', async () => {
    const { data } = await add();
    expect((await undo(data.batchId)).data.undone).toBe(true);
    for (const t of ['media', 'media_files', 'media_persons']) expect(await mcp.familyDb.all(sql.raw(`SELECT 1 FROM ${t}`)), t).toEqual([]);
    expect((await undo(data.batchId)).text).toContain('already undone');
  });

  it('refuses when someone worked with the photo since', async () => {
    const changes: Array<[(photoId: string) => Promise<unknown>, string]> = [
      [async (id) => { await new Promise((r) => setTimeout(r, 5)); await setCaption(mcp.familyDb, id, 'New'); }, 'was edited'],
      [(id) => setPortrait(mcp.familyDb, 'p-ivan', id), 'main photo'],
      [(id) => mcp.familyDb.run(sql`UPDATE media_persons SET person_id = 'p-live' WHERE media_id = ${id}`), 'someone else'],
      [(id) => mcp.familyDb.run(sql`DELETE FROM media WHERE id = ${id}`), 'no longer exists'],
    ];
    for (const [i, [change, message]] of changes.entries()) {
      fetchImage.mockResolvedValue(await picture(['red', 'green', 'blue', 'gold'][i]));
      const { data } = await add();
      await change(data.photoId);
      const res = await undo(data.batchId);
      expect(res.isError, message).toBe(true);
      expect(res.text).toContain(message);
    }
  });

  it('is left to people who may delete photos', async () => {
    const { data } = await add();
    await setRole('editor');
    expect((await undo(data.batchId)).text).toContain('Not allowed');
    expect(await photosOf('p-ivan')).toHaveLength(1);
  });
});
