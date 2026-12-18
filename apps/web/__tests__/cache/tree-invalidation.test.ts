import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Edits made on the tree page must show up on the router.refresh() that
 * follows them. `revalidateTag(tag, 'max')` only marks the cache stale
 * (stale-while-revalidate), so that refresh got the old tree and a new
 * parent appeared only after a later visit. Route handlers can't use
 * updateTag, so they expire the tree's tags with `{ expire: 0 }`.
 */
const ROOTS = ['app/api', 'lib/research'];
const STALE = /revalidateTag\(\s*'(tree-data|persons)'\s*,\s*'max'\s*\)/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

describe('tree cache invalidation', () => {
  it("user-facing writes expire 'tree-data' and 'persons' immediately", () => {
    const root = join(__dirname, '..', '..');
    const offenders = ROOTS.flatMap((r) => files(join(root, r)))
      .filter((f) => STALE.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f));
    expect(offenders).toEqual([]);
  });
});
