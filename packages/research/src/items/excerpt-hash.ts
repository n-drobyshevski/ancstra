import { createHash } from 'node:crypto';

/**
 * Identity of an excerpt: sha256 of its text with whitespace collapsed and
 * case folded, so a re-copy with different line breaks or capitals is the
 * same excerpt and a different passage is not.
 */
export function excerptHash(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
  return createHash('sha256').update(normalized).digest('hex');
}
