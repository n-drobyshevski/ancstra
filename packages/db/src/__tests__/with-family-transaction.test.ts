import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle as drizzleBetterSqlite } from 'drizzle-orm/better-sqlite3';
import Database from 'better-sqlite3';
import { createClient } from '@libsql/client';
import { drizzle as drizzleLibsql } from 'drizzle-orm/libsql';
import { retryWhileBusy, withFamilyTransaction } from '../transaction';
import { wrapWithSlowQueryLogger } from '../perf/slow-query-logger';
import type { FamilyDatabase } from '../index';

/**
 * Which mechanisms are atomic on which driver. The helper's comment cites
 * these tests.
 *
 * The libsql HTTP block runs only when LIBSQL_HTTP_TEST_URL points at a real
 * libsql server (sqld / `turso dev`), e.g.
 *   sqld --http-listen-addr 127.0.0.1:8081 -d /tmp/sqld-data
 *   LIBSQL_HTTP_TEST_URL=http://127.0.0.1:8081 pnpm --filter @ancstra/db test with-family-transaction
 * Without it that block is skipped, so CI does not exercise the HTTP path.
 */

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-tx-'));
afterAll(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

interface Driver {
  name: string;
  make: () => Promise<{ db: FamilyDatabase; close: () => void }>;
}

let fileCounter = 0;

const drivers: Driver[] = [
  {
    name: 'libsql file:',
    make: async () => {
      const client = createClient({ url: `file:${path.join(tmpDir, `a${fileCounter++}.db`)}` });
      return { db: drizzleLibsql({ client }) as unknown as FamilyDatabase, close: () => client.close() };
    },
  },
  {
    // Same wrapper production applies; commit 1150742 fixed client.transaction() through it.
    name: 'libsql file: behind the slow-query Proxy',
    make: async () => {
      const client = wrapWithSlowQueryLogger(createClient({ url: `file:${path.join(tmpDir, `a${fileCounter++}.db`)}` }));
      return { db: drizzleLibsql({ client }) as unknown as FamilyDatabase, close: () => client.close() };
    },
  },
  {
    name: 'better-sqlite3',
    make: async () => {
      const sqlite = new Database(':memory:');
      return { db: drizzleBetterSqlite({ client: sqlite }) as unknown as FamilyDatabase, close: () => sqlite.close() };
    },
  },
];

const httpUrl = process.env.LIBSQL_HTTP_TEST_URL;
if (httpUrl) {
  drivers.push({
    name: 'libsql over HTTP (real server)',
    make: async () => {
      const client = createClient({ url: httpUrl });
      return { db: drizzleLibsql({ client }) as unknown as FamilyDatabase, close: () => client.close() };
    },
  });
  drivers.push({
    name: 'libsql over HTTP behind the slow-query Proxy',
    make: async () => {
      const client = wrapWithSlowQueryLogger(createClient({ url: httpUrl }));
      return { db: drizzleLibsql({ client }) as unknown as FamilyDatabase, close: () => client.close() };
    },
  });
}

async function setup(d: Driver) {
  const h = await d.make();
  await h.db.run(sql`DROP TABLE IF EXISTS tx_rows`);
  await h.db.run(sql`CREATE TABLE tx_rows (id INTEGER PRIMARY KEY, v TEXT NOT NULL)`);
  return h;
}
const count = async (db: FamilyDatabase) => (await db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM tx_rows`))[0].n;

describe.each(drivers)('withFamilyTransaction on $name', (driver) => {
  let h: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    h?.close();
    h = await setup(driver);
  });
  afterAll(() => h?.close());

  it('commits every write when the callback resolves, and returns its value', async () => {
    const out = await withFamilyTransaction(h.db, async (tx) => {
      await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('a')`);
      await Promise.resolve();
      await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('b')`);
      return 'done';
    });
    expect(out).toBe('done');
    expect(await count(h.db)).toBe(2);
  });

  it('rolls back every write when the callback throws after an await, and rethrows', async () => {
    await expect(
      withFamilyTransaction(h.db, async (tx) => {
        await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('a')`);
        await Promise.resolve();
        await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('b')`);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await count(h.db)).toBe(0);
  });

  it('rolls back on a constraint error from a later statement', async () => {
    await expect(
      withFamilyTransaction(h.db, async (tx) => {
        await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('a')`);
        await tx.run(sql`INSERT INTO tx_rows (v) VALUES (NULL)`);
      }),
    ).rejects.toThrow();
    expect(await count(h.db)).toBe(0);
  });

  it('is usable again after a rollback', async () => {
    await expect(withFamilyTransaction(h.db, async () => { throw new Error('x'); })).rejects.toThrow('x');
    await withFamilyTransaction(h.db, async (tx) => { await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('a')`); });
    expect(await count(h.db)).toBe(1);
  });
});

// Savepoint nesting is a libsql feature of the helper (a tx passed back in).
describe.each(drivers.filter((d) => !d.name.startsWith('better-sqlite3')))('nesting on $name', (driver) => {
  it('an inner failure caught by the caller rolls back only the inner part', async () => {
    const h = await setup(driver);
    await withFamilyTransaction(h.db, async (tx) => {
      await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('outer')`);
      await expect(
        withFamilyTransaction(tx, async (inner) => {
          await inner.run(sql`INSERT INTO tx_rows (v) VALUES ('inner')`);
          throw new Error('inner boom');
        }),
      ).rejects.toThrow('inner boom');
    });
    expect(await count(h.db)).toBe(1);
    h.close();
  });
});

describe('why the helper does not use the other mechanisms', () => {
  it('better-sqlite3: drizzle db.transaction(async) commits before the awaits, so a throw rolls nothing back', async () => {
    const sqlite = new Database(':memory:');
    const db = drizzleBetterSqlite({ client: sqlite }) as unknown as FamilyDatabase;
    await db.run(sql`CREATE TABLE tx_rows (id INTEGER PRIMARY KEY, v TEXT NOT NULL)`);
    // Drizzle's better-sqlite3 transaction() is synchronous. better-sqlite3
    // refuses a promise-returning callback outright, and by then the async
    // body is already running: its first statement was rolled back with the
    // refused transaction, everything after the first await runs in autocommit.
    const run = (db as unknown as { transaction: (fn: (tx: FamilyDatabase) => Promise<void>) => unknown }).transaction;
    let body!: Promise<void>;
    expect(() =>
      run.call(db, (tx: FamilyDatabase) => {
        body = (async () => {
          await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('a')`);
          await Promise.resolve();
          await tx.run(sql`INSERT INTO tx_rows (v) VALUES ('b')`);
          throw new Error('boom');
        })();
        return body;
      }),
    ).toThrow(/cannot return a promise/);
    await expect(body).rejects.toThrow('boom');
    expect(await count(db)).toBe(1); // 'b' was written outside any transaction and survived the throw
    sqlite.close();
  });

  it.skipIf(!httpUrl)('libsql over HTTP: raw BEGIN/ROLLBACK is NOT atomic (each execute is its own stream)', async () => {
    const client = createClient({ url: httpUrl! });
    const db = drizzleLibsql({ client }) as unknown as FamilyDatabase;
    await db.run(sql`DROP TABLE IF EXISTS tx_rows`);
    await db.run(sql`CREATE TABLE tx_rows (id INTEGER PRIMARY KEY, v TEXT NOT NULL)`);
    await db.run(sql`BEGIN`);
    await db.run(sql`INSERT INTO tx_rows (v) VALUES ('a')`);
    await expect(db.run(sql`ROLLBACK`)).rejects.toThrow();
    expect(await count(db)).toBe(1);
    client.close();
  });

  it('libsql file: raw BEGIN/ROLLBACK works on a single connection, which is why it passes in tests', async () => {
    const client = createClient({ url: `file:${path.join(tmpDir, `raw${fileCounter++}.db`)}` });
    const db = drizzleLibsql({ client }) as unknown as FamilyDatabase;
    await db.run(sql`CREATE TABLE tx_rows (id INTEGER PRIMARY KEY, v TEXT NOT NULL)`);
    await db.run(sql`BEGIN`);
    await db.run(sql`INSERT INTO tx_rows (v) VALUES ('a')`);
    await db.run(sql`ROLLBACK`);
    expect(await count(db)).toBe(0);
    client.close();
  });
});

describe.each([
  ['plain client', (c: ReturnType<typeof createClient>) => c],
  ['behind the slow-query Proxy', wrapWithSlowQueryLogger],
])('two writers at the same moment (%s)', (_name, wrap) => {
  const open = async () => {
    const url = `file:${path.join(tmpDir, `busy${fileCounter++}.db`)}`;
    const client = wrap(createClient({ url }));
    const db = drizzleLibsql({ client }) as unknown as FamilyDatabase;
    await db.run(sql`CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER NOT NULL)`);
    await db.run(sql`INSERT INTO t VALUES (1, 0)`);
    // Read through another connection: only committed values count.
    const committed = async () => {
      const other = createClient({ url });
      const { rows } = await other.execute('SELECT n FROM t');
      other.close();
      return rows[0].n;
    };
    return { db, committed, close: () => client.close() };
  };
  const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('runs overlapping transactions one after the other', async () => {
    const { db, committed, close } = await open();
    const increment = () => withFamilyTransaction(db, async (tx) => {
      const [row] = await tx.all<{ n: number }>(sql`SELECT n FROM t WHERE id = 1`);
      await pause();
      await tx.run(sql`UPDATE t SET n = ${row.n + 1} WHERE id = 1`);
    });
    await Promise.all([increment(), increment(), increment(), increment()]);
    expect(await committed()).toBe(4);
    close();
  });

  it('lets a single statement wait for a transaction', async () => {
    const { db, committed, close } = await open();
    const slow = withFamilyTransaction(db, async (tx) => {
      await tx.run(sql`UPDATE t SET n = 10 WHERE id = 1`);
      await pause();
    });
    await retryWhileBusy(db, () => db.run(sql`UPDATE t SET n = n + 1 WHERE id = 1`));
    await slow;
    expect(await committed()).toBe(11);
    await db.run(sql`UPDATE t SET n = 12 WHERE id = 1`);
    expect(await committed()).toBe(12);
    close();
  });

  it('never repeats a transaction body, and passes other errors on at once', async () => {
    const { db, close } = await open();
    let runs = 0;
    const busy = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    await expect(withFamilyTransaction(db, async () => { runs++; throw busy; })).rejects.toBe(busy);
    expect(runs).toBe(1);
    let calls = 0;
    await expect(retryWhileBusy(db, async () => { calls++; throw new Error('no such table'); })).rejects.toThrow('no such table');
    expect(calls).toBe(1);
    close();
  });
});
