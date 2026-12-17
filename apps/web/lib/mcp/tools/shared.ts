import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { researchThreads, type FamilyDatabase } from '@ancstra/db';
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
