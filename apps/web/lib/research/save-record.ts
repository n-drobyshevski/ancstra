import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import { persons, researchItems, searchAttempts, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import { createResearchItem, getThread, recordEvent, saveResearchExcerpt, tagPersonToItem, updateResearchItemContent } from '@ancstra/research';
import type { SaveRecordInput } from '@/lib/validators/research-items';
import { pageKey, queryKey } from './page-key';
import { insertSearchAttempt } from './search-attempts';
import { logEntryFor } from './source-log';

const SNIPPET_CHARS = 300;
const TITLE_CHARS = 120;
/** Records saved from one round of the same search share a line in the log. */
const SAME_SEARCH_MS = 12 * 60 * 60 * 1000;

export class PersonGoneError extends Error {}

function titleOf({ title, text, url }: SaveRecordInput): string {
  if (title) return title;
  const line = text?.split('\n').map((l) => l.trim()).find(Boolean);
  if (line) return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1)}…` : line;
  return new URL(url!).hostname.replace(/^www\./, '');
}

/**
 * Save a record, or find the one already saved, and tie it to the person, the
 * current thread and the search that led to it. All or nothing.
 */
export async function saveRecord(
  db: FamilyDatabase,
  input: SaveRecordInput,
  by: { userId: string; threadId: string | null },
): Promise<{ id: string; created: boolean }> {
  return withFamilyTransaction(db, async (tx) => {
    const { personId, search, text, url } = input;
    if (personId) {
      const person = await tx.select({ id: persons.id }).from(persons).where(and(eq(persons.id, personId), isNull(persons.deletedAt))).get();
      if (!person) throw new PersonGoneError();
    }
    const thread = by.threadId ? await getThread(tx, by.threadId) : null;

    const fields = {
      title: titleOf(input),
      url,
      snippet: input.snippet || text?.replace(/\s+/g, ' ').slice(0, SNIPPET_CHARS),
      fullText: text,
      searchQuery: search?.query,
      discoveryMethod: search ? 'search' as const : text ? 'paste_text' as const : 'paste_url' as const,
      createdBy: by.userId,
    };
    // A page can hold several excerpts, each its own record; without text, one record stands for the page.
    let id: string | undefined;
    let created = false;
    if (url) {
      const rows = await tx
        .select({ id: researchItems.id, url: researchItems.url, wordless: sql<number>`COALESCE(${researchItems.fullText}, '') = ''` })
        .from(researchItems).where(isNotNull(researchItems.url)).orderBy(researchItems.createdAt).all();
      const same = rows.filter((r) => pageKey(r.url!) === pageKey(url));
      if (!text) {
        id = same[0]?.id;
      } else if (same.length === 1 && same[0]!.wordless) {
        id = same[0]!.id;
        await updateResearchItemContent(tx, id, { fullText: text });
      } else {
        const saved = await saveResearchExcerpt(tx, { ...fields, url, fullText: text });
        id = saved.id;
        created = saved.status !== 'exists';
      }
    }
    if (!id) {
      id = (await createResearchItem(tx, fields)).id;
      created = true;
    }

    if (personId) await tagPersonToItem(tx, id, personId);
    if (thread && created) {
      await recordEvent(tx, {
        threadId: thread.id, eventType: 'item_attached', actorId: by.userId, researchItemId: id, personId,
        payload: { url: url ?? null },
      });
    }
    if (personId && search) await logFound(tx, { personId, itemId: id, search, userId: by.userId, threadId: thread?.id ?? null });
    return { id, created };
  });
}

async function logFound(
  db: FamilyDatabase,
  { personId, itemId, search, userId, threadId }: {
    personId: string; itemId: string; search: NonNullable<SaveRecordInput['search']>; userId: string; threadId: string | null;
  },
) {
  const recent = await db
    .select({ query: searchAttempts.query })
    .from(searchAttempts)
    .where(and(
      eq(searchAttempts.personId, personId), eq(searchAttempts.outcome, 'found'),
      gt(searchAttempts.searchedAt, new Date(Date.now() - SAME_SEARCH_MS)),
    ))
    .all();
  if (recent.some((r) => r.query && queryKey(r.query) === queryKey(search.query))) return;
  await insertSearchAttempt(db, {
    personId, userId,
    data: { ...logEntryFor(search.sources), threadId, researchItemId: itemId, query: search.query, searchedAt: new Date(), outcome: 'found' },
  });
}
