import { revalidateTag } from 'next/cache';

/** Tags whose readers refresh right after writing (canvas `router.refresh()`,
 *  page reload). They must never be served stale after a mutation. */
export type ReadYourWritesTag = 'tree-data' | 'persons' | 'tree-layouts';

/**
 * Expire cache tags now, so the next read waits for fresh data.
 *
 * `revalidateTag(tag, 'max')` is stale-while-revalidate: the first read after
 * a mutation still returns the OLD entry. On the tree canvas that first read is
 * the refresh right after the write, so a deleted relationship came back.
 * `updateTag` has the semantics we want but only works in Server Actions, and
 * these mutations are Route Handlers, hence `{ expire: 0 }`.
 */
export function expireTags(...tags: ReadYourWritesTag[]): void {
  for (const tag of tags) revalidateTag(tag, { expire: 0 });
}
