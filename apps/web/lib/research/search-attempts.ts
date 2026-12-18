import { and, desc, eq, lt, or } from 'drizzle-orm';
import { searchAttempts, type FamilyDatabase } from '@ancstra/db';
import type { CreateSearchAttemptInput } from '@/lib/validators/search-attempts';

/**
 * Shared by the search-attempts API route (Research log tab) and the MCP
 * `log_search` / `list_research` tools, so both read and write the log the
 * same way.
 */

export type SearchAttemptRow = typeof searchAttempts.$inferSelect;

/** Insert one search attempt. Callers validate with CreateSearchAttemptSchema first. */
export async function insertSearchAttempt(
  db: FamilyDatabase,
  args: { personId: string; userId: string; data: CreateSearchAttemptInput },
): Promise<SearchAttemptRow> {
  const { personId, userId, data } = args;
  const now = new Date();
  const row: SearchAttemptRow = {
    id: crypto.randomUUID(),
    personId,
    threadId: data.threadId ?? null,
    researchItemId: data.researchItemId ?? null,
    providerKind: data.providerKind,
    providerLabel: data.providerLabel ?? null,
    query: data.query ?? null,
    searchedAt: data.searchedAt,
    outcome: data.outcome,
    notes: data.notes ?? null,
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(searchAttempts).values(row).run();
  return row;
}

export interface SearchAttemptCursor {
  searchedAt: number;
  id: string;
}

export interface ListSearchAttemptsArgs {
  /** Omit to list across people (e.g. all attempts of one thread). */
  personId?: string;
  limit: number;
  outcome?: string;
  providerKind?: string;
  threadId?: string;
  cursor?: SearchAttemptCursor | null;
}

/**
 * Search attempts of a person (or of a thread when `personId` is omitted), newest first (searched_at DESC, id DESC).
 * Fetches limit+1 rows to detect another page; `items` holds at most `limit`.
 */
export async function listSearchAttempts(
  db: FamilyDatabase,
  q: ListSearchAttemptsArgs,
): Promise<{ items: SearchAttemptRow[]; hasMore: boolean }> {
  const conditions = [];
  if (q.personId) conditions.push(eq(searchAttempts.personId, q.personId));
  if (q.outcome) conditions.push(eq(searchAttempts.outcome, q.outcome));
  if (q.providerKind) conditions.push(eq(searchAttempts.providerKind, q.providerKind));
  if (q.threadId) conditions.push(eq(searchAttempts.threadId, q.threadId));
  if (q.cursor) {
    // Keyset pagination: (searched_at, id) < (cursor.searched_at, cursor.id) in DESC order.
    const c = q.cursor;
    conditions.push(
      or(
        lt(searchAttempts.searchedAt, new Date(c.searchedAt)),
        and(eq(searchAttempts.searchedAt, new Date(c.searchedAt)), lt(searchAttempts.id, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(searchAttempts)
    .where(and(...conditions))
    .orderBy(desc(searchAttempts.searchedAt), desc(searchAttempts.id))
    .limit(q.limit + 1)
    .all();
  const hasMore = rows.length > q.limit;
  return { items: hasMore ? rows.slice(0, q.limit) : rows, hasMore };
}
