import { eq } from 'drizzle-orm';
import { researchItems } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { createResearchItem, type CreateResearchItemInput } from './queries';
import { excerptHash } from './excerpt-hash';

export type SaveExcerptStatus = 'created' | 'added_excerpt' | 'exists';

export interface SaveExcerptResult {
  id: string;
  status: SaveExcerptStatus;
}

/**
 * Save one excerpt of a page. Several research items may share a URL (a forum
 * thread, a register volume), told apart by the excerpt's hash:
 *  - unknown URL                       -> 'created'
 *  - known URL, same excerpt           -> 'exists' (existing id; nothing is written or changed)
 *  - known URL, different excerpt      -> 'added_excerpt' (a new item with its own id)
 * Rows saved before excerpt_hash existed have it NULL; their full_text is hashed here.
 */
export async function saveResearchExcerpt(
  db: Database,
  input: CreateResearchItemInput & { url: string; fullText: string },
): Promise<SaveExcerptResult> {
  const hash = excerptHash(input.fullText);
  const sameUrl = await db
    .select({ id: researchItems.id, fullText: researchItems.fullText, excerptHash: researchItems.excerptHash })
    .from(researchItems)
    .where(eq(researchItems.url, input.url))
    .all();

  const match = sameUrl.find((r) => (r.excerptHash ?? (r.fullText ? excerptHash(r.fullText) : null)) === hash);
  if (match) return { id: match.id, status: 'exists' };

  const created = await createResearchItem(db, input);
  return { id: created.id, status: sameUrl.length === 0 ? 'created' : 'added_excerpt' };
}
