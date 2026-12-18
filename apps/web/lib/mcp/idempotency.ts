/**
 * Idempotency keys for MCP tools that write (save_family_group today;
 * import_gedcom and merge later). Same behaviour as Stripe's:
 *
 *  - Same user + tool + key and the same request: the stored response is
 *    returned unchanged and nothing is written.
 *  - Same key, different request: an error. A key names one request.
 *  - No key: no protection; a repeated call writes a second set of rows.
 *
 * Where: the family database, table `mcp_idempotency`, primary key
 * (user_id, tool, key). The row holds the request hash (sha-256 of the
 * canonical JSON of the input without the key) and the response JSON.
 * Lifetime: 7 days. Older rows are ignored, and deleted (for the same user
 * and tool) at the start of the next keyed call.
 *
 * Atomicity: the row is inserted inside the same transaction as the tool's
 * writes. A concurrent duplicate then hits the primary key, its transaction
 * rolls back and it replays the winner's response.
 */
import { createHash } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import { mcpIdempotency, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import { McpToolError } from './auth';

export const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const idempotencyKeyArg = {
  description:
    'Optional. A unique string for this save (e.g. a UUID). Retrying with the same key and the same input returns the first result and writes nothing again; the same key with different input is an error. Keys are kept for 7 days per account and tool. Without a key, repeating the call saves everything again.',
} as const;

/** JSON with object keys sorted, so equal data hashes equally whatever the key order. `undefined` members are dropped, as JSON does. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function hashRequest(input: unknown): string {
  return createHash('sha256').update(canonicalJson(input)).digest('hex');
}

const MISMATCH =
  'This idempotency_key was already used with different input. Use a new key for a different request, or resend the original input to get the first result.';

interface Scope {
  userId: string;
  tool: string;
  key: string;
}

function isUniqueViolation(err: unknown): boolean {
  const text = `${(err as Error)?.message ?? ''} ${String((err as { cause?: unknown })?.cause ?? '')} ${String(err)}`;
  return /UNIQUE|PRIMARY KEY|SQLITE_CONSTRAINT/i.test(text);
}

async function findStored(db: FamilyDatabase, s: Scope, hash: string): Promise<string | null> {
  const cutoff = new Date(Date.now() - IDEMPOTENCY_TTL_MS).toISOString();
  const row = await db
    .select()
    .from(mcpIdempotency)
    .where(and(eq(mcpIdempotency.userId, s.userId), eq(mcpIdempotency.tool, s.tool), eq(mcpIdempotency.key, s.key)))
    .get();
  if (!row || row.createdAt < cutoff) return null;
  if (row.requestHash !== hash) throw new McpToolError(MISMATCH);
  return row.responseJson;
}

/**
 * Run `write` once per (user, tool, key). `write` receives the transaction
 * handle, must use it for every query, and returns the response, which is
 * stored with the key and replayed on a retry (`replayed: true`: nothing was
 * written, so skip side effects such as thread events). Without `key` it just runs
 * `write` in a transaction. `request` is hashed without the key.
 */
export async function runIdempotent<T>(opts: {
  db: FamilyDatabase;
  userId: string;
  tool: string;
  key: string | undefined;
  request: unknown;
  write: (tx: FamilyDatabase) => Promise<T>;
}): Promise<{ result: T; replayed: boolean }> {
  const { db, userId, tool, key, request, write } = opts;
  if (!key) return { result: await withFamilyTransaction(db, write), replayed: false };

  const scope = { userId, tool, key };
  const hash = hashRequest(request);
  const cutoff = new Date(Date.now() - IDEMPOTENCY_TTL_MS).toISOString();
  await db
    .delete(mcpIdempotency)
    .where(and(eq(mcpIdempotency.userId, userId), eq(mcpIdempotency.tool, tool), lt(mcpIdempotency.createdAt, cutoff)))
    .run();

  const stored = await findStored(db, scope, hash);
  if (stored !== null) return { result: JSON.parse(stored) as T, replayed: true };

  try {
    const result = await withFamilyTransaction(db, async (tx) => {
      const response = await write(tx);
      await tx
        .insert(mcpIdempotency)
        .values({ userId, tool, key, requestHash: hash, responseJson: JSON.stringify(response), createdAt: new Date().toISOString() })
        .run();
      return response;
    });
    return { result, replayed: false };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // A concurrent call with the same key committed first; the transaction rolled back. Replay it.
    const winner = await findStored(db, scope, hash);
    if (winner === null) throw err;
    return { result: JSON.parse(winner) as T, replayed: true };
  }
}
