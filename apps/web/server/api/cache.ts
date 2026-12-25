import { revalidateTag } from 'next/cache';
import { expireTags, type ReadYourWritesTag } from '@/lib/cache/expire-tags';

const READ_YOUR_WRITES: ReadonlySet<string> = new Set<ReadYourWritesTag>([
  'tree-data',
  'persons',
  'tree-layouts',
]);

export function invalidateTags(tags: ReadonlyArray<string>): void {
  for (const tag of tags) {
    if (READ_YOUR_WRITES.has(tag)) expireTags(tag as ReadYourWritesTag);
    else revalidateTag(tag, 'max');
  }
}
