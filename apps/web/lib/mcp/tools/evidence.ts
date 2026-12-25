import { z } from 'zod';
import { inArray } from 'drizzle-orm';
import { researchItems, SOURCE_KINDS, type FamilyDatabase } from '@ancstra/db';
import { quoteOccursIn } from '@ancstra/research';
import { McpToolError } from '../auth';

export const quoteArg = z
  .string()
  .max(2000)
  .optional()
  .describe(
    'The words of the source that state this fact, copied exactly. Checked against the saved excerpt: whitespace (spaces, line breaks) is ignored, everything else (case, punctuation, letters) must match. Required for confidence "high".',
  );

export const SOURCE_KIND_HELP =
  'primary: made at or near the event by someone who witnessed it (a register entry, a census sheet, a gravestone). derivative: copied or compiled from another record (an index, a transcription, a published extract). authored: a narrative written later (a book, an article, a family tree). Leave it out when unknown; unknown counts as derivative.';

export const sourceKindArg = z.enum(SOURCE_KINDS).optional().describe(SOURCE_KIND_HELP);

export const derivedFromArg = z
  .string()
  .min(1)
  .optional()
  .describe('Id of the saved source this one relies on (a reprint, an index of a register). Reprints of one document count as one source when facts are corroborated.');

export interface QuoteSubject {
  /** What the caller sent for this fact. */
  quote?: string | null;
  /** The confidence the fact will have after the call. */
  confidence?: string | null;
  /** The quote already stored on the fact, if any. */
  storedQuote?: string | null;
}

/**
 * Problems with one fact's quote, each prefixed with `at` (e.g. `facts[2]`).
 * A sent quote must occur in the cited source's text; a fact that ends up
 * `high` needs a quote, either sent or already stored.
 */
export function quoteProblems(
  at: string,
  subject: QuoteSubject,
  source: { id: string; fullText: string | null } | null,
): string[] {
  const errors: string[] = [];
  const sent = subject.quote?.trim();
  if (subject.quote !== undefined && subject.quote !== null) {
    if (!sent) errors.push(`${at}.quote: must not be empty.`);
    else if (!source) errors.push(`${at}.quote: the fact has no saved source, so the quote cannot be checked.`);
    else if (!quoteOccursIn(sent, source.fullText)) {
      errors.push(`${at}.quote: not found in source ${source.id}. Copy the words exactly; only whitespace is ignored (case, punctuation and letters must match).`);
    }
  }
  const effective = sent || subject.storedQuote?.trim();
  if (subject.confidence === 'high' && !effective) {
    errors.push(`${at}.confidence: "high" needs a quote: pass the exact words of the source that state this fact, or use "medium".`);
  }
  return errors;
}

export async function loadSources(db: FamilyDatabase, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<string, { id: string; fullText: string | null }>();
  const rows = await db
    .select({ id: researchItems.id, fullText: researchItems.fullText })
    .from(researchItems)
    .where(inArray(researchItems.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, r]));
}

export function nothingSaved(errors: string[]): never {
  throw new McpToolError(`Nothing was saved. ${errors.length} problem${errors.length === 1 ? '' : 's'}:\n${errors.map((e) => `- ${e}`).join('\n')}`);
}
