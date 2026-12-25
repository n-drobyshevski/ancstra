/**
 * Initialise local mode: create the data directory (~/.ancstra, or
 * ANCSTRA_DATA_DIR) and the central database schema if they are missing.
 * Idempotent and non-interactive; safe to run on every start.
 *
 * Usage (from the repo root):
 *   pnpm --filter @ancstra/db db:init:local
 *   ANCSTRA_DATA_DIR=/tmp/ancstra-dev pnpm --filter @ancstra/db db:init:local
 *
 * Reuses CENTRAL_SCHEMA_SQL (the full central DDL, all IF NOT EXISTS) and
 * ensureCentralSchema(), so no drizzle-kit push is needed. Per-family databases
 * are created later by createFamily().
 */
import fs from 'node:fs';
import { createClient } from '@libsql/client';
import {
  createCentralDb,
  ensureCentralSchema,
  getCentralDbPath,
  getFamiliesDir,
  getLocalDataDir,
  isWebMode,
  toLibsqlFileUrl,
} from '../src/index';
import { CENTRAL_SCHEMA_SQL } from '../src/test-fixtures/central-schema';

async function main() {
  if (isWebMode(process.env.CENTRAL_DATABASE_URL)) {
    console.error(
      'CENTRAL_DATABASE_URL points at Turso (web mode). db:init:local only prepares the local SQLite setup; unset it to continue.',
    );
    process.exit(1);
  }

  const dataDir = getLocalDataDir();
  const familiesDir = getFamiliesDir();
  const centralPath = process.env.CENTRAL_DATABASE_URL || getCentralDbPath();

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(familiesDir, { recursive: true });

  const existed = fs.existsSync(centralPath);

  const client = createClient({
    url: centralPath.startsWith('file:') ? centralPath : toLibsqlFileUrl(centralPath),
  });
  await client.executeMultiple(CENTRAL_SCHEMA_SQL);
  client.close();

  await ensureCentralSchema(createCentralDb(centralPath));

  const check = createClient({
    url: centralPath.startsWith('file:') ? centralPath : toLibsqlFileUrl(centralPath),
  });
  const res = await check.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  check.close();

  console.log(`Data directory:   ${dataDir}`);
  console.log(`Families folder:  ${familiesDir}`);
  console.log(`Central database: ${centralPath} (${existed ? 'already existed' : 'created'})`);
  console.log(`Tables (${res.rows.length}): ${res.rows.map((r) => String(r.name)).join(', ')}`);
}

main().catch((err) => {
  console.error('db:init:local failed:', err);
  process.exit(1);
});
