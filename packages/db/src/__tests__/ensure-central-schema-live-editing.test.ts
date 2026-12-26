import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { createCentralDb, ensureCentralSchema } from '../index';
import { CENTRAL_SCHEMA_SQL } from '../test-fixtures/central-schema';

/** Live editing was a switch of each user; the family setting starts with what the owner had. */
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-central-'));
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

async function before(name: string, policy: 0 | 1) {
  fs.mkdirSync(tmpDir, { recursive: true });
  const url = `file:${path.join(tmpDir, `${name}.db`)}`;
  const client = createClient({ url });
  await client.executeMultiple(CENTRAL_SCHEMA_SQL.replace(/^\s*live_editing .*\n/m, ''));
  const owners: [string, number, string][] = [
    ['default-on', 1, '{}'], ['chosen-on', 1, '{"liveEditing":true}'], ['one-off', 1, '{"liveEditing":false,"research":true}'],
    ['all-off', 0, '{"liveEditing":true}'], ['broken', 1, 'not json'],
  ];
  for (const [id, enabled, features] of owners) {
    await client.batch([
      { sql: `INSERT INTO users (id, email, name) VALUES (?, ?, ?)`, args: [id, `${id}@example.test`, id] },
      { sql: `INSERT INTO family_registry (id, name, owner_id, db_filename) VALUES (?, ?, ?, 'x.db')`, args: [id, id, id] },
      { sql: `INSERT INTO user_preferences (user_id, experimental_enabled, experimental_features) VALUES (?, ?, ?)`, args: [id, enabled, features] },
    ]);
  }
  await client.batch([
    `INSERT INTO users (id, email, name) VALUES ('no-prefs', 'n@example.test', 'n')`,
    `INSERT INTO family_registry (id, name, owner_id, db_filename) VALUES ('no-prefs', 'n', 'no-prefs', 'x.db')`,
    `INSERT OR REPLACE INTO platform_settings (id, experimental_features_allow_users) VALUES ('global', ${policy})`,
  ]);
  client.close();
  return createCentralDb(url);
}
const live = async (db: ReturnType<typeof createCentralDb>) =>
  (await db.all<{ id: string }>(sql`SELECT id FROM family_registry WHERE live_editing = 1 ORDER BY id`)).map((r) => r.id);

it('stays on where the owner had it on, and only the first time', async () => {
  const db = await before('allowed', 1);
  await ensureCentralSchema(db);
  expect(await live(db)).toEqual(['broken', 'chosen-on', 'default-on']);
  await db.run(sql`UPDATE family_registry SET live_editing = 0 WHERE id = 'default-on'`);
  await ensureCentralSchema(db);
  expect(await live(db)).toEqual(['broken', 'chosen-on']);
});

it('stays off everywhere if the platform had experimental features off', async () => {
  const db = await before('refused', 0);
  await ensureCentralSchema(db);
  expect(await live(db)).toEqual([]);
});
