import 'dotenv/config';
import path from 'path';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { createClient } from '@libsql/client';
import { createLogger } from '@ancstra/shared';
import * as schema from './family-schema';
import * as centralSchema from './central-schema';
import { wrapWithSlowQueryLogger } from './perf/slow-query-logger';
import { ensurePersonsFts, personsFtsBuildStatements } from './persons-fts';
import { getCentralDbPath, getFamiliesDir, toLibsqlFileUrl } from './local-paths';

export * from './local-paths';

const log = createLogger('db');

/** Returns true when the slow-query Proxy should be applied. */
function shouldWrapSlowQuery(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.PERF_SLOW_QUERY_ENABLED === '1'
  );
}

/** Create (and optionally wrap) a libsql client. */
function makeClient(config: Parameters<typeof createClient>[0]) {
  const client = createClient(config);
  return shouldWrapSlowQuery() ? wrapWithSlowQueryLogger(client) : client;
}

export function isWebMode(url?: string): boolean {
  return (url || '').startsWith('libsql://');
}

function resolveUrl(url: string): { url: string; authToken?: string } {
  if (url.startsWith('libsql://')) {
    // Use HTTPS transport for serverless compatibility (Vercel);
    // also trim the auth token — trailing whitespace makes it an invalid HTTP header
    const httpsUrl = url.replace('libsql://', 'https://');
    return { url: httpsUrl, authToken: process.env.TURSO_AUTH_TOKEN?.trim() };
  }
  if (url.startsWith('file:')) return { url };
  const absPath = path.isAbsolute(url) ? url : path.resolve(url);
  return { url: toLibsqlFileUrl(absPath) };
}

export function createDb(url?: string) {
  const dbUrl = url || process.env.DATABASE_URL || './ancstra.db';
  const client = makeClient(resolveUrl(dbUrl));
  return drizzle({ client, schema });
}

export function createCentralDb(url?: string) {
  const dbUrl = url || process.env.CENTRAL_DATABASE_URL || getCentralDbPath();
  const client = makeClient(resolveUrl(dbUrl));
  return drizzle({ client, schema: centralSchema });
}

export function createFamilyDb(dbFilename: string) {
  let dbUrl: string;
  if (dbFilename.startsWith('libsql://') || dbFilename.startsWith('file:')) {
    dbUrl = dbFilename;
  } else {
    dbUrl = path.join(getFamiliesDir(), dbFilename);
  }
  const client = makeClient(resolveUrl(dbUrl));
  return drizzle({ client, schema });
}

// Map<dbKey, in-flight ensureFamilySchema promise> — coalesces concurrent
// callers so we don't double-run rebuildAllSummaries. Set-based caching
// only added the dbKey *after* the body finished, so two parallel callers
// (e.g., dashboard slot + family.listMine after a fresh signup) both passed
// the early-return check and both ran the rebuild, racing to INSERT into
// person_summary and tripping the UNIQUE(person_id) index on the loser.
//
// On rejection we delete the entry so the next request can retry — caching a
// failed promise would permanently break the family for this process.
const _ensuredDbs = new Map<string, Promise<void>>();

/**
 * Ensure critical denormalized tables exist in a family database.
 * Safe to call on every request — uses IF NOT EXISTS and caches per process.
 * Needed because these tables were added after initial migrations.
 */
export async function ensureFamilySchema(db: FamilyDatabase, dbKey?: string): Promise<void> {
  if (!dbKey) {
    return ensureFamilySchemaInner(db);
  }
  const existing = _ensuredDbs.get(dbKey);
  if (existing) return existing;
  const promise = ensureFamilySchemaInner(db, dbKey).catch((err) => {
    _ensuredDbs.delete(dbKey);
    throw err;
  });
  _ensuredDbs.set(dbKey, promise);
  return promise;
}

async function ensureFamilySchemaInner(db: FamilyDatabase, dbKey?: string): Promise<void> {

  await db.run(sql`
    CREATE TABLE IF NOT EXISTS ancestor_paths (
      ancestor_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      descendant_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      depth INTEGER NOT NULL,
      PRIMARY KEY (ancestor_id, descendant_id)
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_ap_descendant ON ancestor_paths(descendant_id, depth)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_ap_ancestor ON ancestor_paths(ancestor_id, depth)`);

  await db.run(sql`
    CREATE TABLE IF NOT EXISTS factsheets (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT 'person'
        CHECK (entity_type IN ('person', 'couple', 'family_unit')),
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'ready', 'promoted', 'merged', 'dismissed')),
      notes TEXT,
      promoted_person_id TEXT REFERENCES persons(id),
      promoted_at TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_factsheets_status ON factsheets(status)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_factsheets_created_by ON factsheets(created_by)`);

  // Bundle A 2026-05-23: factsheet_links gains 'partner' relationship_type,
  // 'unknown' confidence band, and orthogonal `contested` boolean. The
  // legacy ALTERs for source_handle/target_handle are subsumed by this
  // CREATE TABLE — legacy DBs predating those columns will still have them
  // because ensureFamilySchemaInner ran the ALTERs on a prior cold start
  // before this code shipped. The recreate-if-no-partner block below also
  // preserves them on copy.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS factsheet_links (
      id TEXT PRIMARY KEY,
      from_factsheet_id TEXT NOT NULL REFERENCES factsheets(id) ON DELETE CASCADE,
      to_factsheet_id TEXT NOT NULL REFERENCES factsheets(id) ON DELETE CASCADE,
      relationship_type TEXT NOT NULL
        CHECK (relationship_type IN ('parent_child', 'spouse', 'partner', 'sibling')),
      source_fact_id TEXT,
      confidence TEXT NOT NULL DEFAULT 'medium'
        CHECK (confidence IN ('high', 'medium', 'low', 'unknown')),
      contested INTEGER NOT NULL DEFAULT 0,
      source_handle TEXT,
      target_handle TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (from_factsheet_id, to_factsheet_id, relationship_type)
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_factsheet_links_from ON factsheet_links(from_factsheet_id)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_factsheet_links_to ON factsheet_links(to_factsheet_id)`);

  // Bundle A 2026-05-23: existing DBs predate the partner/contested expansion.
  // SQLite has no ALTER CHECK — rename-old, create-new, copy-data, drop-old.
  //
  // Deep-legacy fix 2026-05-24: the rebuild block below INSERT...SELECTs from
  // the old table, including columns source_handle/target_handle/contested.
  // DBs that predate Bundle A AND predate those earlier additive ALTERs (very
  // old dev DBs) don't have those columns, so the SELECT throws
  // "no such column: contested". Pre-ALTER them defensively here so the rebuild's
  // SELECT always finds what it needs. Each ALTER is idempotent via try/catch.
  try {
    await db.run(sql`ALTER TABLE factsheet_links ADD COLUMN contested INTEGER NOT NULL DEFAULT 0`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE factsheet_links ADD COLUMN source_handle TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE factsheet_links ADD COLUMN target_handle TEXT`);
  } catch { /* column already exists */ }

  const [linksRow] = await db.all<{ sql: string }>(
    sql`SELECT sql FROM sqlite_master WHERE type='table' AND name='factsheet_links'`,
  );
  if (linksRow && !linksRow.sql.includes("'partner'")) {
    await db.run(sql`BEGIN IMMEDIATE`);
    try {
      await db.run(sql`PRAGMA foreign_keys = OFF`);
      await db.run(sql`ALTER TABLE factsheet_links RENAME TO __old_factsheet_links`);
      await db.run(sql`
        CREATE TABLE factsheet_links (
          id TEXT PRIMARY KEY,
          from_factsheet_id TEXT NOT NULL REFERENCES factsheets(id) ON DELETE CASCADE,
          to_factsheet_id TEXT NOT NULL REFERENCES factsheets(id) ON DELETE CASCADE,
          relationship_type TEXT NOT NULL
            CHECK (relationship_type IN ('parent_child', 'spouse', 'partner', 'sibling')),
          source_fact_id TEXT,
          confidence TEXT NOT NULL DEFAULT 'medium'
            CHECK (confidence IN ('high', 'medium', 'low', 'unknown')),
          contested INTEGER NOT NULL DEFAULT 0,
          source_handle TEXT,
          target_handle TEXT,
          created_at TEXT NOT NULL,
          UNIQUE (from_factsheet_id, to_factsheet_id, relationship_type)
        )
      `);
      await db.run(sql`
        INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, source_fact_id, confidence, contested, source_handle, target_handle, created_at)
        SELECT id, from_factsheet_id, to_factsheet_id, relationship_type, source_fact_id,
               confidence, COALESCE(contested, 0), source_handle, target_handle, created_at
        FROM __old_factsheet_links
      `);
      await db.run(sql`DROP TABLE __old_factsheet_links`);
      await db.run(sql`CREATE INDEX IF NOT EXISTS idx_factsheet_links_from ON factsheet_links(from_factsheet_id)`);
      await db.run(sql`CREATE INDEX IF NOT EXISTS idx_factsheet_links_to ON factsheet_links(to_factsheet_id)`);
      await db.run(sql`COMMIT`);
      await db.run(sql`PRAGMA foreign_keys = ON`);
    } catch (err) {
      await db.run(sql`ROLLBACK`);
      await db.run(sql`PRAGMA foreign_keys = ON`);
      throw err;
    }
  }

  // Add factsheet columns to research_facts if not present
  try {
    await db.run(sql`ALTER TABLE research_facts ADD COLUMN factsheet_id TEXT REFERENCES factsheets(id)`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE research_facts ADD COLUMN accepted INTEGER`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`CREATE INDEX IF NOT EXISTS idx_research_facts_factsheet ON research_facts(factsheet_id)`);
  } catch { /* index already exists */ }

  // Bundle A 2026-05-23: research_facts gains contested + provenance.
  // factType enum gains sibling_name (no CHECK; TS enum is the truth).
  try {
    await db.run(sql`ALTER TABLE research_facts ADD COLUMN contested INTEGER NOT NULL DEFAULT 0`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE research_facts ADD COLUMN provenance TEXT NOT NULL DEFAULT 'derived'`);
  } catch { /* column already exists */ }

  // 'disputed' was conflating a state with a level; new shape is low + contested=1.
  await db.run(sql`
    UPDATE research_facts
    SET confidence = 'low', contested = 1
    WHERE confidence = 'disputed'
  `);

  // Provenance backfill — derive from existing references.
  await db.run(sql`
    UPDATE research_facts
    SET provenance = CASE
      WHEN source_citation_id IS NOT NULL THEN 'cited'
      WHEN research_item_id IS NOT NULL THEN 'derived'
      ELSE 'user_inference'
    END
    WHERE provenance = 'derived' AND (source_citation_id IS NOT NULL OR research_item_id IS NULL)
  `);

  // 2026-12-17: research_facts.person_id must be NULLable. Facts about
  // someone not yet in the tree (factsheet facts, unanchored research) have
  // no person, and the Drizzle schema already models the column as optional,
  // but FAMILY_SCHEMA_DDL created it NOT NULL, so every such insert failed.
  // SQLite has no ALTER COLUMN. This uses the create-new / copy / drop-old /
  // rename-new order from https://sqlite.org/lang_altertable.html so that
  // foreign keys in other tables (factsheet_links.source_fact_id,
  // research_thread_events.research_fact_id) keep pointing at
  // "research_facts" by name.
  const factsInfo = await db.all<{ name: string; notnull: number }>(sql`PRAGMA table_info(research_facts)`);
  if (factsInfo.some((c) => c.name === 'person_id' && Number(c.notnull) === 1)) {
    const [factsTable] = await db.all<{ sql: string }>(
      sql`SELECT sql FROM sqlite_master WHERE type='table' AND name='research_facts'`,
    );
    const dependents = await db.all<{ sql: string }>(
      sql`SELECT sql FROM sqlite_master WHERE type IN ('index','trigger') AND tbl_name='research_facts' AND sql IS NOT NULL`,
    );
    const newTableSql = factsTable.sql
      .replace(/person_id\s+TEXT\s+NOT\s+NULL/i, 'person_id TEXT')
      .replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?["`]?research_facts["`]?/i, 'CREATE TABLE __new_research_facts');
    await db.run(sql`PRAGMA foreign_keys = OFF`);
    await db.run(sql`BEGIN IMMEDIATE`);
    try {
      await db.run(sql.raw(newTableSql));
      await db.run(sql`INSERT INTO __new_research_facts SELECT * FROM research_facts`);
      await db.run(sql`DROP TABLE research_facts`);
      await db.run(sql`ALTER TABLE __new_research_facts RENAME TO research_facts`);
      for (const dep of dependents) await db.run(sql.raw(dep.sql));
      await db.run(sql`COMMIT`);
    } catch (err) {
      await db.run(sql`ROLLBACK`);
      await db.run(sql`PRAGMA foreign_keys = ON`);
      throw err;
    }
    await db.run(sql`PRAGMA foreign_keys = ON`);
  }

  // Several excerpts per URL: research_items gains excerpt_hash and locator.
  // Existing rows keep NULL; readers hash full_text on comparison.
  try {
    await db.run(sql`ALTER TABLE research_items ADD COLUMN excerpt_hash TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE research_items ADD COLUMN locator TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`CREATE INDEX IF NOT EXISTS idx_research_items_url ON research_items(url)`);
  } catch { /* research_items has no url column on a very old fixture */ }

  // Evidence: quote on a fact, source kind and independence on an item.
  // All nullable; existing rows keep NULL.
  try {
    await db.run(sql`ALTER TABLE research_facts ADD COLUMN quote TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE research_items ADD COLUMN source_kind TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE research_items ADD COLUMN derived_from_item_id TEXT`);
  } catch { /* column already exists */ }

  // Bundle A 2026-05-23: research_items.status rename to lifecycle vocab.
  // 'merged' collapses into 'extracted' (was only set when an item fed multiple
  // factsheets, which 'extracted' already implies — see spec §3.3).
  await db.run(sql`UPDATE research_items SET status = 'collected' WHERE status = 'draft'`);
  await db.run(sql`UPDATE research_items SET status = 'processed' WHERE status = 'ready'`);
  await db.run(sql`UPDATE research_items SET status = 'extracted' WHERE status IN ('promoted', 'merged')`);
  await db.run(sql`UPDATE research_items SET status = 'discarded' WHERE status = 'dismissed'`);

  // Bundle A 2026-05-23: retire proposed_relationships side-channel.
  // AI proposeRelationship tool now materialises a factsheet instead (T8).
  // Reader-side rewired to factsheets in T4.5. Safe to drop.
  // Idempotent — DROP IF EXISTS is safe on DBs that never had the table.
  await db.run(sql`DROP TABLE IF EXISTS proposed_relationships`);

  // Research Threads Phase 1 (2026-05): link factsheets back to the thread
  // that spawned them. Nullable — factsheets created before threads existed
  // have no thread.
  try {
    await db.run(sql`ALTER TABLE factsheets ADD COLUMN created_thread_id TEXT`);
  } catch { /* column already exists */ }
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_factsheets_thread ON factsheets(created_thread_id)`);

  // Research Threads + Thread Events tables — mirror of migration 0009
  // (0009_parallel_stingray.sql). Existing dev DBs predate that migration; without
  // these back-fill CREATE TABLEs, POST /api/research/threads 500s with
  // "no such table: research_threads".
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS research_threads (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      seed_person_id TEXT REFERENCES persons(id) ON DELETE SET NULL,
      seed_factsheet_id TEXT REFERENCES factsheets(id) ON DELETE SET NULL,
      seed_research_item_id TEXT REFERENCES research_items(id) ON DELETE SET NULL,
      summary TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      closed_at TEXT
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_threads_status ON research_threads(status)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_threads_created_by ON research_threads(created_by)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_threads_updated_at ON research_threads(updated_at)`);

  // Bundle B 2026-05-24: thread_id is NULLable here so fresh DBs get the
  // right shape directly (Inbox-context reverse transitions may not be tied
  // to a thread). The table-recreate block below handles legacy DBs that
  // were created with thread_id TEXT NOT NULL.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS research_thread_events (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT REFERENCES research_threads(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      factsheet_id TEXT REFERENCES factsheets(id) ON DELETE SET NULL,
      person_id TEXT REFERENCES persons(id) ON DELETE SET NULL,
      research_item_id TEXT REFERENCES research_items(id) ON DELETE SET NULL,
      research_fact_id TEXT REFERENCES research_facts(id) ON DELETE SET NULL,
      source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
      link_id TEXT REFERENCES factsheet_links(id) ON DELETE SET NULL,
      reason TEXT,
      payload_json TEXT,
      occurred_at TEXT NOT NULL
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_thread_events_thread ON research_thread_events(thread_id, occurred_at)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_thread_events_factsheet ON research_thread_events(factsheet_id)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_thread_events_person ON research_thread_events(person_id)`);

  // Bundle B 2026-05-24: research_thread_events.thread_id must become NULLable
  // for Inbox-context reverse transitions that aren't tied to a thread.
  // SQLite has no ALTER COLUMN — rename-old, create-new, copy-data, drop-old.
  const [eventsTableRow] = await db.all<{ sql: string }>(
    sql`SELECT sql FROM sqlite_master WHERE type='table' AND name='research_thread_events'`,
  );
  if (eventsTableRow && eventsTableRow.sql.includes('thread_id TEXT NOT NULL')) {
    await db.run(sql`PRAGMA foreign_keys = OFF`);
    await db.run(sql`BEGIN IMMEDIATE`);
    try {
      await db.run(sql`ALTER TABLE research_thread_events RENAME TO __old_research_thread_events`);
      await db.run(sql`
        CREATE TABLE research_thread_events (
          id TEXT PRIMARY KEY,
          thread_id TEXT REFERENCES research_threads(id) ON DELETE CASCADE,
          event_type TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          factsheet_id TEXT REFERENCES factsheets(id) ON DELETE SET NULL,
          person_id TEXT REFERENCES persons(id) ON DELETE SET NULL,
          research_item_id TEXT REFERENCES research_items(id) ON DELETE SET NULL,
          research_fact_id TEXT REFERENCES research_facts(id) ON DELETE SET NULL,
          source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
          link_id TEXT REFERENCES factsheet_links(id) ON DELETE SET NULL,
          reason TEXT,
          payload_json TEXT,
          occurred_at TEXT NOT NULL
        )
      `);
      await db.run(sql`
        INSERT INTO research_thread_events
          (id, thread_id, event_type, actor_id, factsheet_id, person_id,
           research_item_id, research_fact_id, source_id, link_id,
           reason, payload_json, occurred_at)
        SELECT id, thread_id, event_type, actor_id, factsheet_id, person_id,
               research_item_id, research_fact_id, source_id, link_id,
               reason, payload_json, occurred_at
        FROM __old_research_thread_events
      `);
      await db.run(sql`DROP TABLE __old_research_thread_events`);
      await db.run(sql`CREATE INDEX IF NOT EXISTS idx_thread_events_thread ON research_thread_events(thread_id, occurred_at)`);
      await db.run(sql`CREATE INDEX IF NOT EXISTS idx_thread_events_factsheet ON research_thread_events(factsheet_id)`);
      await db.run(sql`CREATE INDEX IF NOT EXISTS idx_thread_events_person ON research_thread_events(person_id)`);
      await db.run(sql`COMMIT`);
    } catch (err) {
      await db.run(sql`ROLLBACK`);
      await db.run(sql`PRAGMA foreign_keys = ON`);
      throw err;
    }
    await db.run(sql`PRAGMA foreign_keys = ON`);
  }

  // Bundle B 2026-05-24: events gains `contested` boolean for GEDCOM dispute affordance.
  try {
    await db.run(sql`ALTER TABLE events ADD COLUMN contested INTEGER NOT NULL DEFAULT 0`);
  } catch { /* column already exists */ }

  // Bundle C 2026-05-24: events.source_factsheet_id tracks promote origin
  // for PATCH dedup. See spec §4.1.
  try {
    await db.run(sql`ALTER TABLE events ADD COLUMN source_factsheet_id TEXT REFERENCES factsheets(id) ON DELETE SET NULL`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`CREATE INDEX IF NOT EXISTS idx_events_source_factsheet ON events(source_factsheet_id)`);
  } catch { /* index already exists */ }

  // Bundle D 2026-05-25: factsheets.cluster_promotion_id stamps cluster identity
  // for precise (non-heuristic) cluster detection. See spec §2.1.
  try {
    await db.run(sql`ALTER TABLE factsheets ADD COLUMN cluster_promotion_id TEXT`);
  } catch { /* column already exists — idempotent */ }
  try {
    await db.run(sql`
      CREATE INDEX IF NOT EXISTS idx_factsheets_cluster_promotion_id
      ON factsheets(cluster_promotion_id)
      WHERE cluster_promotion_id IS NOT NULL
    `);
  } catch { /* index already exists — idempotent */ }

  // Bundle E 2026-05-26: search_attempts table + indexes. See spec §2.1 + §6.1.
  // No ALTER (this is a new table) — CREATE TABLE IF NOT EXISTS is sufficient
  // on warm DBs because the table simply didn't exist before.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS search_attempts (
      id TEXT PRIMARY KEY,
      person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      thread_id TEXT REFERENCES research_threads(id) ON DELETE SET NULL,
      research_item_id TEXT REFERENCES research_items(id) ON DELETE SET NULL,
      provider_kind TEXT NOT NULL,
      provider_label TEXT,
      query TEXT,
      searched_at INTEGER NOT NULL,
      outcome TEXT NOT NULL,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
  await db.run(sql`
    CREATE INDEX IF NOT EXISTS idx_search_attempts_person
    ON search_attempts(person_id, searched_at)
  `);
  await db.run(sql`
    CREATE INDEX IF NOT EXISTS idx_search_attempts_thread
    ON search_attempts(thread_id)
  `);
  await db.run(sql`
    CREATE INDEX IF NOT EXISTS idx_search_attempts_research_item
    ON search_attempts(research_item_id)
  `);

  // Research links (custom per-family external links) — mirror of the research_links migration.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS research_links (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      url_template TEXT NOT NULL,
      region TEXT NOT NULL DEFAULT 'web',
      category TEXT NOT NULL DEFAULT 'web',
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // Research link pins — mirror of the research_link_pins migration.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS research_link_pins (
      user_id TEXT NOT NULL,
      link_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, link_key)
    )
  `);

  // Thread candidates — mirror of the thread_candidates migration.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS thread_candidates (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES research_threads(id) ON DELETE CASCADE,
      factsheet_id TEXT NOT NULL REFERENCES factsheets(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(thread_id, factsheet_id, role)
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_thread_candidates_thread ON thread_candidates(thread_id)`);

  // MCP idempotency keys — mirror of the mcp_idempotency migration.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS mcp_idempotency (
      user_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, tool, key)
    )
  `);

  // Tree groups (background frames on the canvas) — mirror of FAMILY_SCHEMA_DDL.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS tree_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'sky',
      kind TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual', 'place')),
      place_query TEXT,
      visible INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS tree_group_members (
      group_id TEXT NOT NULL REFERENCES tree_groups(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      mode TEXT NOT NULL DEFAULT 'include' CHECK (mode IN ('include', 'exclude')),
      PRIMARY KEY (group_id, person_id)
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_tree_group_members_person ON tree_group_members(person_id)`);

  // Media (photos of people) — mirror of FAMILY_SCHEMA_DDL.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      caption TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS media_files (
      media_id TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
      thumb BLOB NOT NULL,
      "full" BLOB NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS media_persons (
      media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
      is_portrait INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (media_id, person_id)
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_media_persons_person ON media_persons(person_id)`);
  await db.run(sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_media_persons_portrait ON media_persons(person_id) WHERE is_portrait = 1`);

  // Pins, areas and joined surnames of the map — mirror of FAMILY_SCHEMA_DDL.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS place_locations (
      place_key TEXT PRIMARY KEY,
      place_text TEXT NOT NULL,
      latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
      longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
      source TEXT NOT NULL CHECK (source IN ('manual', 'geonames')),
      matched_name TEXT,
      external_id TEXT,
      created_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS map_areas (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      corners TEXT NOT NULL,
      place_key TEXT,
      created_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_map_areas_place ON map_areas(place_key)`);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS surname_spellings (
      surname_key TEXT PRIMARY KEY,
      set_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // Change batches — mirror of the change_batches migration.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS change_batches (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      created_by TEXT NOT NULL,
      token_id TEXT,
      created_at TEXT NOT NULL,
      undone_at TEXT,
      summary TEXT NOT NULL DEFAULT '',
      undoes_batch_id TEXT
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS change_batch_items (
      batch_id TEXT NOT NULL REFERENCES change_batches(id) ON DELETE CASCADE,
      table_name TEXT NOT NULL,
      row_id TEXT NOT NULL,
      action TEXT NOT NULL,
      before_json TEXT,
      PRIMARY KEY (batch_id, table_name, row_id)
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_change_items_row ON change_batch_items(table_name, row_id)`);

  // Added 2026-12; SQLite throws when the column already exists.
  try {
    await db.run(sql`ALTER TABLE persons ADD COLUMN unconfirmed INTEGER NOT NULL DEFAULT 0`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE persons ADD COLUMN living_source TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE persons ADD COLUMN ruled_out_at TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE persons ADD COLUMN ruled_out_reason TEXT`);
  } catch { /* column already exists */ }

  await db.run(sql`
    CREATE TABLE IF NOT EXISTS person_summary (
      person_id TEXT PRIMARY KEY REFERENCES persons(id) ON DELETE CASCADE,
      given_name TEXT NOT NULL DEFAULT '',
      surname TEXT NOT NULL DEFAULT '',
      sex TEXT NOT NULL,
      is_living INTEGER NOT NULL,
      birth_date TEXT,
      death_date TEXT,
      birth_date_sort INTEGER,
      death_date_sort INTEGER,
      birth_place TEXT,
      death_place TEXT,
      spouse_count INTEGER NOT NULL DEFAULT 0,
      child_count INTEGER NOT NULL DEFAULT 0,
      parent_count INTEGER NOT NULL DEFAULT 0,
      has_name INTEGER NOT NULL DEFAULT 0,
      has_birth_event INTEGER NOT NULL DEFAULT 0,
      has_birth_place INTEGER NOT NULL DEFAULT 0,
      has_death_event INTEGER NOT NULL DEFAULT 0,
      has_source INTEGER NOT NULL DEFAULT 0,
      sources_count INTEGER NOT NULL DEFAULT 0,
      completeness INTEGER NOT NULL DEFAULT 0,
      validation TEXT NOT NULL DEFAULT 'confirmed',
      updated_at_sort TEXT,
      updated_at TEXT NOT NULL
    )
  `);

  // Facet columns added 2026-04 — older DBs predate them, so ALTER idempotently.
  // SQLite throws when a column already exists; the try/catch swallows that.
  for (const col of [
    'has_name INTEGER NOT NULL DEFAULT 0',
    'has_birth_event INTEGER NOT NULL DEFAULT 0',
    'has_birth_place INTEGER NOT NULL DEFAULT 0',
    'has_death_event INTEGER NOT NULL DEFAULT 0',
    'has_source INTEGER NOT NULL DEFAULT 0',
    'sources_count INTEGER NOT NULL DEFAULT 0',
    'completeness INTEGER NOT NULL DEFAULT 0',
    "validation TEXT NOT NULL DEFAULT 'confirmed'",
    'updated_at_sort TEXT',
  ]) {
    try {
      await db.run(sql.raw(`ALTER TABLE person_summary ADD COLUMN ${col}`));
    } catch { /* column already exists */ }
  }
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_person_summary_validation ON person_summary(validation)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_person_summary_completeness ON person_summary(completeness)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_person_summary_birth_sort ON person_summary(birth_date_sort)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_person_summary_death_sort ON person_summary(death_date_sort)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_person_summary_sources_count ON person_summary(sources_count)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_person_summary_updated_sort ON person_summary(updated_at_sort)`);

  // One-time facet backfill after schema upgrade. Tracked via _ancstra_meta so
  // we don't rebuild on every cold start.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS _ancstra_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  const [versionRow] = await db.all<{ value: string }>(
    sql`SELECT value FROM _ancstra_meta WHERE key = 'person_summary_facets_version'`,
  );
  const currentVersion = versionRow?.value ?? '0';
  if (currentVersion < '1') {
    log.info('person_summary facets out of date — running rebuildAllSummaries');
    const { rebuildAllSummaries } = await import('./person-summary');
    await rebuildAllSummaries(db);
    await db.run(sql`
      INSERT OR REPLACE INTO _ancstra_meta(key, value)
      VALUES ('person_summary_facets_version', '1')
    `);
  }

  // One-time cleanup (2026-12): deletes used to leave the person's family
  // links and summary row behind, so deleted people still showed up in the
  // People list and as parents. New deletes clean up after themselves.
  const [unlinkRow] = await db.all<{ value: string }>(
    sql`SELECT value FROM _ancstra_meta WHERE key = 'deleted_person_links_version'`,
  );
  if ((unlinkRow?.value ?? '0') < '1') {
    // Tidying only: a failure must not keep people out of their tree. The
    // version stays unset, so the next process start tries again.
    try {
      const { unlinkDeletedPersons, repairAfterUnlink } = await import('./deleted-persons');
      const unlinked = await unlinkDeletedPersons(db);
      await repairAfterUnlink(db, unlinked);
      await db.run(sql`
        INSERT OR REPLACE INTO _ancstra_meta(key, value)
        VALUES ('deleted_person_links_version', '1')
      `);
      log.info(
        { relatives: unlinked.personIds.length, families: unlinked.dissolvedFamilyIds.length },
        'family links of deleted persons removed',
      );
    } catch (err) {
      log.warn({ err }, 'could not remove family links of deleted persons — will retry');
    }
  }

  // One-time repair (2026-12): adding a father and a mother one at a time
  // gave each a family of their own with the child in both, so the tree drew
  // two single parents instead of a couple. New links fill the free slot.
  const [splitRow] = await db.all<{ value: string }>(
    sql`SELECT value FROM _ancstra_meta WHERE key = 'split_parent_families_version'`,
  );
  if ((splitRow?.value ?? '0') < '1') {
    try {
      const { joinSplitParents, repairAfterJoin } = await import('./split-parents');
      const joined = await joinSplitParents(db);
      await repairAfterJoin(db, joined);
      await db.run(sql`
        INSERT OR REPLACE INTO _ancstra_meta(key, value)
        VALUES ('split_parent_families_version', '1')
      `);
      log.info({ children: joined.childIds.length }, 'children with split parent families joined');
    } catch (err) {
      log.warn({ err }, 'could not join split parent families — will retry');
    }
  }

  // One-time fill (2026-12): people kept in a tree group called "not
  // confirmed" get the mark. Version 2 runs it once more: until then, joining
  // the group didn't mark anyone and a merge could take the mark away.
  const [unconfirmedRow] = await db.all<{ value: string }>(
    sql`SELECT value FROM _ancstra_meta WHERE key = 'unconfirmed_from_groups_version'`,
  );
  if ((unconfirmedRow?.value ?? '0') < '2') {
    try {
      const { markUnconfirmedFromGroups } = await import('./unconfirmed');
      const marked = await markUnconfirmedFromGroups(db);
      await db.run(sql`
        INSERT OR REPLACE INTO _ancstra_meta(key, value)
        VALUES ('unconfirmed_from_groups_version', '2')
      `);
      log.info({ marked }, 'people marked as unconfirmed from their tree group');
    } catch (err) {
      log.warn({ err }, 'could not mark unconfirmed people from tree groups — will retry');
    }
  }

  // Who may be living (2026-12). Until then everyone without a death date was
  // stored as living, whatever century they were born in. A failure must not
  // keep people out of their tree: the next process start tries again.
  try {
    const { ensureLiving } = await import('./living-status');
    const changed = await ensureLiving(db, dbKey);
    if (changed > 0) log.info({ changed }, 'living status worked out');
  } catch (err) {
    log.warn({ err }, 'could not work out who may be living — will retry');
  }

  // Dashboard performance indexes (added 2026-04). Existing DBs predate these
  // — created here idempotently so cold-cache loads don't full-scan persons/families/events.
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_persons_deleted_created ON persons(deleted_at, created_at)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_families_deleted ON families(deleted_at)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_events_person_type ON events(person_id, event_type)`);

  // FTS5 full-text search on person_names — works on all backends (local + Turso).
  // Versioned via _ancstra_meta: DBs created with the old default-tokenizer
  // index (no ё folding) are rebuilt once, then triggers keep it in sync.
  if (await ensurePersonsFts(db)) {
    log.info('persons_fts created or upgraded — index rebuilt from person_names');
  }
}

const _ensuredCentralDbs = new Set<string>();

/**
 * Ensure central-DB schema additions are present.
 * Idempotent: safe to call on every request — uses ALTER ... IF NOT EXISTS-equivalent
 * try/catch and CREATE INDEX IF NOT EXISTS. Process-cached per dbKey.
 *
 * Mirrors ensureFamilySchema() above. Used for additive schema changes that were
 * introduced after initial deployments (which were initialized via drizzle-kit push).
 */
export async function ensureCentralSchema(db: CentralDatabase, dbKey?: string): Promise<void> {
  if (dbKey && _ensuredCentralDbs.has(dbKey)) return;

  // Sub-spec A 2026-04-30: JWT staleness counter on users table
  try {
    await db.run(sql`ALTER TABLE users ADD COLUMN memberships_version INTEGER NOT NULL DEFAULT 0`);
  } catch { /* column already exists */ }

  // Sub-spec A 2026-04-30: DB-enforce single owner per family
  await db.run(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_family_members_family_owner
      ON family_members (family_id) WHERE role = 'owner'
  `);

  // Platform-admin v1 2026-05-01: cross-family super-admin flag
  try {
    await db.run(sql`ALTER TABLE users ADD COLUMN is_platform_admin INTEGER NOT NULL DEFAULT 0`);
  } catch { /* column already exists */ }

  // Platform-admin v1 2026-05-01: audit trail for platform-level actions.
  // Separate from activity_feed which requires NOT NULL family_id.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS platform_audit_log (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      metadata TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_platform_audit_actor_date ON platform_audit_log(actor_user_id, created_at)`);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_platform_audit_target ON platform_audit_log(target_type, target_id)`);

  // Per-user preferences (Phase 1 of role-specific settings, 2026-05-08).
  // Every authenticated user owns their own row; no role gating applied.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      locale TEXT NOT NULL DEFAULT 'en-US',
      timezone TEXT NOT NULL DEFAULT 'UTC',
      density TEXT NOT NULL DEFAULT 'comfortable' CHECK(density IN ('comfortable', 'compact')),
      notify_email INTEGER NOT NULL DEFAULT 1,
      notify_activity INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Editor defaults (Phase 3 of role-specific settings, 2026-05-08). ALTER for
  // existing DBs; new DBs pick these up via the schema default in their initial
  // CREATE TABLE elsewhere.
  for (const col of [
    "default_privacy_level TEXT NOT NULL DEFAULT 'private'",
    "default_gedcom_export_mode TEXT NOT NULL DEFAULT 'shareable'",
    "default_citation_style TEXT NOT NULL DEFAULT 'evidence-explained'",
    'living_threshold_years INTEGER NOT NULL DEFAULT 100',
  ]) {
    try {
      await db.run(sql.raw(`ALTER TABLE family_registry ADD COLUMN ${col}`));
    } catch { /* column already exists */ }
  }

  // Experimental features gating (2026-05-09). Per-user opt-in columns plus
  // platform-wide policy singleton. See packages/auth/src/experimental.ts.
  // Tree visualization preferences (2026-05-09): per-user toggle for
  // anti-overlap behavior on node-style mode switch.
  for (const col of [
    'experimental_enabled INTEGER NOT NULL DEFAULT 0',
    "experimental_features TEXT NOT NULL DEFAULT '{}'",
    'tree_auto_spread INTEGER NOT NULL DEFAULT 1',
    'tree_genealogical_ordering INTEGER NOT NULL DEFAULT 1',
  ]) {
    try {
      await db.run(sql.raw(`ALTER TABLE user_preferences ADD COLUMN ${col}`));
    } catch { /* column already exists */ }
  }

  await db.run(sql`
    CREATE TABLE IF NOT EXISTS platform_settings (
      id TEXT PRIMARY KEY DEFAULT 'global',
      experimental_features_allow_users INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by TEXT REFERENCES users(id)
    )
  `);
  // Seed the singleton row. INSERT OR IGNORE so it's safe on every cold start.
  await db.run(sql`INSERT OR IGNORE INTO platform_settings (id) VALUES ('global')`);

  // Live editing became a family setting (2026-12-26). It was an experimental
  // feature of each user, on unless switched off, so a family starts with what
  // its owner had.
  let addedLiveEditing = false;
  try {
    await db.run(sql`ALTER TABLE family_registry ADD COLUMN live_editing INTEGER NOT NULL DEFAULT 0`);
    addedLiveEditing = true;
  } catch { /* column already exists */ }
  if (addedLiveEditing) {
    await db.run(sql`
      UPDATE family_registry SET live_editing = 1
      WHERE (SELECT experimental_features_allow_users FROM platform_settings WHERE id = 'global') = 1
        AND owner_id IN (
          SELECT user_id FROM user_preferences
          WHERE experimental_enabled = 1
            AND coalesce(json_extract(
              CASE WHEN json_valid(experimental_features) THEN experimental_features ELSE '{}' END,
              '$.liveEditing'
            ), 1) <> 0
        )
    `);
  }

  // Soft-delete columns for platform-admin delete action (2026-05-10).
  // Read paths must filter `deleted_at IS NULL`. Idempotent ALTER —
  // throws "duplicate column" on re-run, which we swallow.
  try {
    await db.run(sql`ALTER TABLE users ADD COLUMN deleted_at TEXT`);
  } catch { /* column already exists */ }
  try {
    await db.run(sql`ALTER TABLE family_registry ADD COLUMN deleted_at TEXT`);
  } catch { /* column already exists */ }

  // MCP personal access tokens (2026-12-17). New table, so CREATE TABLE IF
  // NOT EXISTS is enough on warm DBs. See ADR-016.
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS mcp_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      scopes TEXT NOT NULL DEFAULT '["research"]',
      expires_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    )
  `);
  await db.run(sql`CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user ON mcp_tokens(user_id)`);

  // OAuth for claude.ai connectors (2026-12-18, ADR-020): grants live in
  // mcp_tokens; clients and authorization codes get their own tables.
  for (const col of [
    'oauth_client_id TEXT',
    'refresh_token_hash TEXT',
    'refresh_expires_at TEXT',
  ]) {
    try {
      await db.run(sql.raw(`ALTER TABLE mcp_tokens ADD COLUMN ${col}`));
    } catch { /* column already exists */ }
  }
  await db.run(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_mcp_tokens_refresh
      ON mcp_tokens(refresh_token_hash) WHERE refresh_token_hash IS NOT NULL
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS oauth_clients (
      id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      redirect_uris TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  await db.run(sql`
    CREATE TABLE IF NOT EXISTS oauth_auth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      scopes TEXT NOT NULL,
      resource TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    )
  `);

  if (dbKey) _ensuredCentralDbs.add(dbKey);
}

export type CentralDatabase = ReturnType<typeof createCentralDb>;
export type FamilyDatabase = ReturnType<typeof createFamilyDb>;

/**
 * Legacy FTS5 init via better-sqlite3 (local mode only).
 * In production, FTS5 is now initialised via ensureFamilySchema() which
 * works on all backends including Turso. This function is kept for the
 * CLI seed/migration path where better-sqlite3 is available.
 */
export function initFts5(url?: string) {
  const dbPath = url || process.env.DATABASE_URL || './ancstra.db';
  if (isWebMode(dbPath)) {
    log.info('FTS5 init skipped in web mode');
    return;
  }

  // Dynamic require for local-only FTS5 init (better-sqlite3 is a dev/optional dependency)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const BetterSqlite3 = require('better-sqlite3');
  const raw = new BetterSqlite3(dbPath);

  try {
    // Same definition as ensureFamilySchema (see persons-fts.ts), so the two
    // paths never leave triggers and index out of step.
    raw.transaction(() => {
      for (const statement of personsFtsBuildStatements()) raw.exec(statement);
    })();
  } finally {
    raw.close();
  }
}

/**
 * Set WAL mode and busy timeout for local SQLite databases.
 * Only works in local mode (better-sqlite3); skipped for Turso/web mode.
 */
export function initLocalPragmas(url?: string) {
  const dbPath = url || process.env.DATABASE_URL || './ancstra.db';
  if (isWebMode(dbPath)) return;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const BetterSqlite3 = require('better-sqlite3');
  const raw = new BetterSqlite3(dbPath);
  try {
    raw.pragma('journal_mode = WAL');
    raw.pragma('busy_timeout = 5000');
    log.info('WAL mode and busy_timeout set');
  } finally {
    raw.close();
  }
}

export type Database = ReturnType<typeof createDb>;
export * from './family-schema';
export * as centralSchema from './central-schema';
export * from './quality-queries';
export * from './unconfirmed';
export * from './ruled-out';
export { rebuildClosureTable, addChildToFamily, removeChildFromFamily } from './closure-table';
export { rebuildAllSummaries, refreshSummary, refreshSummaries, refreshRelatedSummaries } from './person-summary';
export { refreshLiving, setLivingLimit } from './living-status';
export { unlinkDeletedPersons, repairAfterUnlink, type UnlinkedRelatives } from './deleted-persons';
export { ensurePersonsFts, rebuildPersonsFts } from './persons-fts';
export { backupDatabase, pruneBackups, restoreDatabase } from './backup';
export * from './vocab';
export { retryWhileBusy, withFamilyTransaction } from './transaction';
export * from './change-batches';
