import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFamilyDb, createdItems, getBatch, getBatchItems, readRows, recordItems, startBatch, withFamilyTransaction } from '../index';
import { runFamilySchemaDDL } from '../turso';

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-batches-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return createFamilyDb(url);
}

describe('change batch helpers', () => {
  it('records a batch and its items, in chunks, atomically with the surrounding transaction', async () => {
    const db = await freshDb();
    const ids = Array.from({ length: 4500 }, (_, i) => `p${i}`);
    const batch = await withFamilyTransaction(db, async (tx) => {
      const b = await startBatch(tx, { kind: 'gedcom_import', createdBy: 'u1', tokenId: 't1', summary: 's' });
      await recordItems(tx, b.id, [...createdItems('persons', ids), { tableName: 'persons', rowId: 'x', action: 'updated', beforeJson: '{"a":1}' }]);
      return b;
    });
    const stored = await getBatch(db, batch.id);
    expect(stored).toMatchObject({ kind: 'gedcom_import', createdBy: 'u1', tokenId: 't1', undoneAt: null, undoesBatchId: null });
    const items = await getBatchItems(db, batch.id);
    expect(items).toHaveLength(4501);
    expect(items.find((i) => i.rowId === 'x')).toMatchObject({ action: 'updated', beforeJson: '{"a":1}' });
    expect(items.find((i) => i.rowId === 'p7')).toMatchObject({ action: 'created', beforeJson: null });
  });

  it('rolls the batch back with a failed transaction', async () => {
    const db = await freshDb();
    let id = '';
    await expect(withFamilyTransaction(db, async (tx) => {
      id = (await startBatch(tx, { kind: 'promotion', createdBy: 'u1' })).id;
      await recordItems(tx, id, createdItems('persons', ['a']));
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(await getBatch(db, id)).toBeNull();
  });

  it('readRows returns whole rows for a list of ids', async () => {
    const db = await freshDb();
    const now = new Date().toISOString();
    await db.run(sqlInsertPerson('a', now));
    await db.run(sqlInsertPerson('b', now));
    const rows = await readRows(db, 'persons', ['a', 'zzz']);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'a', sex: 'U', version: 1 });
  });
});

import { sql } from 'drizzle-orm';
const sqlInsertPerson = (id: string, now: string) =>
  sql`INSERT INTO persons (id, created_at, updated_at) VALUES (${id}, ${now}, ${now})`;
