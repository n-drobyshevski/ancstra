import { cacheLife, cacheTag } from 'next/cache';
import { listThreads, type ListThreadsFilters } from '@ancstra/research';
import { getFamilyDb } from '@/lib/db';

/**
 * Cached thread lists for the switcher and the tree. `dbFilename` is an argument
 * so that it is part of the cache key. Writes expire `threads-list` through
 * `researchChanged`; the thread pages themselves read uncached.
 */

// ---------------------------------------------------------------------------
// Thread list (filtered).
// Status is included in the cache key by virtue of being part of `filters`.
// ---------------------------------------------------------------------------
export async function getCachedThreadList(
  dbFilename: string,
  filters: ListThreadsFilters = {},
) {
  'use cache';
  cacheLife('dashboard');
  cacheTag('threads-list');
  if (filters.status) cacheTag(`threads-list:status:${filters.status}`);

  const db = await getFamilyDb(dbFilename);
  return listThreads(db, filters);
}
