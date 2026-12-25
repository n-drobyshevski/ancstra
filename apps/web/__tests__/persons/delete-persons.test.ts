// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';

vi.mock('@/lib/auth/api-guard', () => ({
  withAuth: vi.fn(),
  withOptimisticLock: vi.fn(),
  logAndInvalidate: vi.fn(),
  handleAuthError: (err: unknown) => { throw err; },
}));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

import {
  addChildToFamily,
  createFamilyDb,
  ensureFamilySchema,
  refreshRelatedSummaries,
  type FamilyDatabase,
} from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { DELETE } from '@/app/api/persons/[id]/route';
import { POST as BULK } from '@/app/api/persons/bulk/route';
import { withAuth } from '@/lib/auth/api-guard';
import { assemblePersonDetail, linkChildToParent } from '@/lib/queries';
import { queryPersonsList } from '@/lib/persons/query-persons-list';
import { bulkDeletePersons } from '@/lib/persons/bulk-delete';

// Runs on libsql with the full family schema: the driver, the foreign keys and
// the transactions are the ones production uses.

const NOW = '2026-01-01T00:00:00.000Z';
const FILTERS = {
  q: '', sex: [], living: [], validation: [], bornFrom: null, bornTo: null, diedFrom: null, diedTo: null,
  place: '', placeScope: 'birth', citations: 'any', hasProposals: false, complGte: null,
  sort: 'edited', dir: 'desc', page: 1, size: 20, hide: [],
} as unknown as Parameters<typeof queryPersonsList>[1];

let dir: string;
let db: FamilyDatabase;

async function person(id: string) {
  await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES (${id}, 'M', 1, ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, ${id}, 'Test', 1, ${NOW})`);
}

async function parentOf(familyId: string, parentId: string, childId: string) {
  await db.run(sql`INSERT INTO families (id, partner1_id, created_at, updated_at) VALUES (${familyId}, ${parentId}, ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES (${`c-${familyId}`}, ${familyId}, ${childId}, ${NOW})`);
  await addChildToFamily(db, familyId, childId);
  await refreshRelatedSummaries(db, childId);
}

const listed = async () => (await queryPersonsList(db, FILTERS)).items.map((p) => p.id).sort();
const parentsOf = async (id: string) => (await assemblePersonDetail(db, id))!.parents.map((p) => p.id);

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'ancstra-delete-'));
  const url = `file:${path.join(dir, 'family.sqlite').replaceAll('\\', '/')}`;
  await runFamilySchemaDDL(url);
  db = createFamilyDb(url);
  await ensureFamilySchema(db);
  vi.mocked(withAuth).mockResolvedValue({ ctx: {}, familyDb: db, centralDb: {} } as never);

  for (const id of ['dad', 'dup1', 'dup2', 'son', 'mom']) await person(id);
  await parentOf('f0', 'dad', 'son');
  await parentOf('f1', 'dup1', 'son');
  await parentOf('f2', 'dup2', 'son');
});

afterEach(() => {
  (db as unknown as { $client: { close(): void } }).$client.close();
  rmSync(dir, { recursive: true, force: true });
});

const bulk = (ids: string[]) =>
  BULK(new Request('http://t/api/persons/bulk', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', scope: { kind: 'ids', ids } }),
  }));

describe('deleting duplicate people', () => {
  it('bulk delete removes them from the list and from the child\'s parents', async () => {
    const res = await bulk(['dup1', 'dup2']);

    expect(await res.json()).toEqual({ affected: 2 });
    expect(await listed()).toEqual(expect.arrayContaining(['dad', 'son']));
    expect(await listed()).not.toEqual(expect.arrayContaining(['dup1']));
    expect(await listed()).not.toEqual(expect.arrayContaining(['dup2']));
    expect(await parentsOf('son')).toEqual(['dad']);
  });

  it('single delete does the same', async () => {
    for (const id of ['dup1', 'dup2']) {
      const res = await DELETE(new Request('http://t', { method: 'DELETE' }), { params: Promise.resolve({ id }) });
      expect(res.status).toBe(200);
    }
    expect(await parentsOf('son')).toEqual(['dad']);
    expect(await listed()).not.toEqual(expect.arrayContaining(['dup1']));
  });

  it('leaves room for the second parent, next to the real first one', async () => {
    await expect(linkChildToParent(db as never, 'mom', 'son')).rejects.toThrow('already has two parents');

    await bulk(['dup1', 'dup2']);
    const { familyId } = await linkChildToParent(db as never, 'mom', 'son');

    expect(familyId).toBe('f0');
    const [row] = await db.all<{ partner1_id: string; partner2_id: string }>(
      sql`SELECT partner1_id, partner2_id FROM families WHERE id = 'f0'`,
    );
    expect(row).toEqual({ partner1_id: 'dad', partner2_id: 'mom' });
  });

  it('cleans up people deleted before this fix when the tree is next opened', async () => {
    await db.run(sql`DELETE FROM _ancstra_meta WHERE key = 'deleted_person_links_version'`);
    await bulkDeletePersons(db as never, ['dup1', 'dup2']);
    expect(await parentsOf('son')).toHaveLength(3);

    await ensureFamilySchema(db);

    expect(await parentsOf('son')).toEqual(['dad']);
    expect(await listed()).not.toEqual(expect.arrayContaining(['dup1']));

    // Once per database: a later start does not scan again.
    await bulkDeletePersons(db as never, ['dad']);
    await ensureFamilySchema(db);
    expect(await parentsOf('son')).toEqual(['dad']);
  });
});
