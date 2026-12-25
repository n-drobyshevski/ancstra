// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * A write that expires the tree's caches by itself looks right to the person
 * who made it, but nobody else's open tree hears about it. All of them go
 * through lib/live/changed.ts, which does both.
 */
const ROOT = join(__dirname, '..', '..');
const HELPER = join('lib', 'live', 'changed.ts');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' || name === '__tests__' ? [] : files(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

const sources = ['app', 'lib', 'server'].flatMap((d) => files(join(ROOT, d)))
  .map((path) => ({ name: relative(ROOT, path), text: readFileSync(path, 'utf8') }));

describe('writes to the tree are announced', () => {
  it("only lib/live/changed.ts expires 'tree-data', 'persons' and 'tree-layouts'", () => {
    const TAG = /'(tree-data|persons|tree-layouts)'/;
    const offenders = sources.filter(({ name, text }) => {
      if (name === HELPER) return false;
      // Direct calls, tag lists passed to invalidateTags, and loops over a list.
      const calls = text.match(/(revalidateTag|updateTag|invalidateTags)\([^;]*?\);/g) ?? [];
      const lists = /revalidateTag|updateTag|invalidateTags|_TAGS\b/.test(text) ? text.match(/\[[^\][]*\]/g) ?? [] : [];
      return [...calls, ...lists.filter((l) => /'(dashboard|activity|dashboard-stats)'/.test(l))].some((c) => TAG.test(c));
    }).map((s) => s.name);
    expect(offenders).toEqual([]);
  });

  it('every route that writes to the tree or a layout uses the helper', () => {
    const writers = sources.filter(({ name, text }) =>
      name.startsWith(join('app', 'api') + sep)
      && /withAuth\(\s*'(person:(create|edit|delete)|family:(create|edit|delete)|event:(create|edit|delete)|media:(upload|delete))'/.test(text));
    expect(writers.length).toBeGreaterThan(10);
    expect(writers.filter(({ text }) => !text.includes("from '@/lib/live/changed'")).map((s) => s.name)).toEqual([]);
  });
});
