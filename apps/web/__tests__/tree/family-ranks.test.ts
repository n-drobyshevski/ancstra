import { describe, it, expect } from 'vitest';
import { shortenLines } from '../../components/tree/family-ranks';

type Lines = Array<[number, number]>;
const total = (lines: Lines, rank: ArrayLike<number>) => lines.reduce((s, [a, b]) => s + rank[b] - rank[a], 0);

/** Rows counted from the top: valid, but not the shortest. */
function fromTheTop(count: number, lines: Lines): Int32Array {
  const rank = new Int32Array(count);
  for (let k = 0; k < count; k += 1) for (const [a, b] of lines) rank[b] = Math.max(rank[b], rank[a] + 1);
  return rank;
}

/** Shortest total by trying every assignment of rows. */
function bruteForce(count: number, lines: Lines): number {
  let best = Infinity;
  const rank = new Int32Array(count);
  const visit = (u: number) => {
    if (u === count) {
      best = Math.min(best, total(lines, rank));
      return;
    }
    for (let r = 0; r < count; r += 1) {
      rank[u] = r;
      if (lines.every(([a, b]) => Math.max(a, b) > u || rank[b] > rank[a])) visit(u + 1);
    }
  };
  visit(0);
  return best;
}

describe('shortenLines', () => {
  it('moves a whole branch, not only single couples', () => {
    // 0→1→2→3→4 is one side of a family, 5→4 the other, 5→6→7 its branch.
    const lines: Lines = [[0, 1], [1, 2], [2, 3], [3, 4], [5, 4], [5, 6], [6, 7]];
    const rank = fromTheTop(8, lines);
    expect(total(lines, rank)).toBe(10);
    shortenLines([0, 1, 2, 3, 4, 5, 6, 7], lines, rank);
    expect(lines.map(([a, b]) => rank[b] - rank[a])).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it('finds the shortest total on small graphs', () => {
    let seed = 11;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 60; round += 1) {
      const count = 4 + Math.floor(rand() * 3);
      const lines: Lines = [];
      for (let b = 1; b < count; b += 1) {
        // One line to an earlier unit keeps the graph connected.
        const first = Math.floor(rand() * b);
        for (let a = 0; a < b; a += 1) if (a === first || rand() < 0.3) lines.push([a, b]);
      }
      const rank = fromTheTop(count, lines);
      shortenLines(Array.from({ length: count }, (_, i) => i), lines, rank);
      for (const [a, b] of lines) expect(rank[b]).toBeGreaterThan(rank[a]);
      expect(total(lines, rank)).toBe(bruteForce(count, lines));
    }
  });

  it('leaves units outside the component alone', () => {
    const rank = Int32Array.from([0, 1, 2, 7]);
    shortenLines([0, 1, 2], [[0, 1], [1, 2]], rank);
    expect(rank[3]).toBe(7);
  });
});
