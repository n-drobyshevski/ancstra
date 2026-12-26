/**
 * The second argument our write routes pass to revalidateTag for a tag.
 * Most tags use 'max' (stale-while-revalidate). Two groups expire immediately,
 * so the router.refresh() or reload after an edit shows it: the tree's tags
 * (lib/live/changed.ts) and the research tags (lib/cache/research-changed.ts).
 */
export const IMMEDIATE_TAGS: ReadonlySet<string> = new Set([
  'tree-data', 'persons', 'tree-layouts',
  'factsheets', 'factsheets-list', 'factsheet-count', 'factsheet-links', 'inbox-count', 'threads-list', 'research-items',
]);
const IMMEDIATE_PREFIX = /^(factsheet-|thread:)/;

export function expectedRevalidateProfile(tag: unknown): 'max' | { expire: 0 } {
  return typeof tag === 'string' && (IMMEDIATE_TAGS.has(tag) || IMMEDIATE_PREFIX.test(tag)) ? { expire: 0 } : 'max';
}
