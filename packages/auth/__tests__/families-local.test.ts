import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import { createFamilyDb, getFamiliesDir } from '@ancstra/db';
import { createFamily } from '../src/families';

describe('createFamily in local mode', () => {
  let db: TestCentralDb;

  beforeEach(async () => {
    delete process.env.CENTRAL_DATABASE_URL;
    db = createTestCentralDb();
    const now = new Date().toISOString();
    await db.insert(centralSchema.users).values({
      id: 'user-1', email: 'a@test.com', name: 'Alice', createdAt: now, updatedAt: now,
    }).run();
  });

  it('writes under ANCSTRA_DATA_DIR, not the real home directory', () => {
    expect(process.env.ANCSTRA_DATA_DIR).toBeTruthy();
    expect(getFamiliesDir().startsWith(process.env.ANCSTRA_DATA_DIR!)).toBe(true);
  });

  it('creates a family database file that contains the persons table', async () => {
    const { dbFilename } = await createFamily(db, { name: 'Smith', ownerId: 'user-1' });

    const file = path.join(getFamiliesDir(), dbFilename);
    expect(fs.existsSync(file)).toBe(true);

    // Open it the same way the app does, then look for the core table.
    const familyDb = createFamilyDb(dbFilename);
    const rows = await familyDb.all<{ name: string }>(
      sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'persons'`,
    );
    expect(rows.map((r) => r.name)).toEqual(['persons']);
  });
});
