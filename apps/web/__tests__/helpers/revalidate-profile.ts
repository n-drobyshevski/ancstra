/**
 * The second argument our write routes pass to revalidateTag for a tag.
 * Most tags use 'max' (stale-while-revalidate). The tree's own tags expire
 * immediately, so the router.refresh() or reload after an edit gets the new tree and layout
 * (see __tests__/cache/tree-invalidation.test.ts).
 */
export const IMMEDIATE_TAGS: ReadonlySet<string> = new Set(['tree-data', 'persons', 'tree-layouts']);

export function expectedRevalidateProfile(tag: unknown): 'max' | { expire: 0 } {
  return typeof tag === 'string' && IMMEDIATE_TAGS.has(tag) ? { expire: 0 } : 'max';
}
