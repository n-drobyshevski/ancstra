import { z } from 'zod';
import { revalidateTag } from 'next/cache';
import { eq } from 'drizzle-orm';
import { FACT_SEX_VALUES, researchThreads, type FamilyDatabase } from '@ancstra/db';
import { addEvent, type AddEventInput } from '@ancstra/research';
import { McpToolError } from '../auth';

export const familyArg = z
  .string()
  .optional()
  .describe('Family id or exact name from list_families. Optional when the account has one family.');

export const threadArg = z
  .string()
  .optional()
  .describe('Research thread to log this step in (from start_thread or list_research).');

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true } as const;
export const ADDITIVE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false } as const;

/** Fail early on a bad thread id instead of writing data and then losing the event. */
export async function assertThread(db: FamilyDatabase, threadId: string | undefined) {
  if (!threadId) return;
  const row = await db
    .select({ id: researchThreads.id, status: researchThreads.status })
    .from(researchThreads)
    .where(eq(researchThreads.id, threadId))
    .get();
  if (!row) throw new McpToolError(`No research thread ${threadId}.`);
}

/** Thread events are a log; a failed write never undoes the research step. */
export async function logThreadEvent(
  db: FamilyDatabase,
  threadId: string | undefined,
  event: Omit<AddEventInput, 'threadId'>,
) {
  if (!threadId) return;
  try {
    await addEvent(db, { ...event, threadId });
  } catch (err) {
    console.warn('[mcp] thread event failed', err);
  }
}

export const NAME_FORMAT_HELP =
  'Names: prefer a given_name fact (the given name with patronymic, e.g. "Pyotr Sergeevich") plus a surname fact (e.g. "Ivanov"); they are used as-is when the person is created. A single name fact may be written "Given /Surname/" (surname between slashes); without slashes the first word is taken as the given name. sex is M, F or U. Record names exactly as written in the source: do not reorder, transliterate or guess word order.';

export const FACT_TYPE_HELP =
  'What the value is. For names use given_name (with patronymic) + surname rather than name; name may be "Given /Surname/". sex takes M, F or U.';

export function isSexValue(value: string): boolean {
  return (FACT_SEX_VALUES as readonly string[]).includes(value.trim().toUpperCase());
}

export const DATE_FACT_TYPES = new Set<string>(['birth_date', 'death_date', 'marriage_date']);

export const CONFIDENCE = z
  .enum(['high', 'medium', 'low'])
  .describe('high: the source states it directly and is near the event. medium: stated, but late or secondary. low: inferred or uncertain.');

export function revalidateResearch() {
  revalidateTag('factsheets-list', 'max');
  revalidateTag('factsheet-count', 'max');
  revalidateTag('factsheets', 'max');
  revalidateTag('threads-list', 'max');
}

/** Opaque pagination cursor: JSON in base64url. `decodeCursor` throws an McpToolError on garbage. */
export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function decodeCursor<T>(cursor: string, valid: (v: unknown) => v is T): T {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (valid(parsed)) return parsed;
  } catch {
    /* fall through */
  }
  throw new McpToolError('Invalid cursor: pass the nextCursor value from the previous response unchanged.');
}
