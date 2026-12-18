import { describe, it, expect } from 'vitest';
import { computeGroupFrames, placeChips, type FrameNode, type FrameOptions } from '@/components/tree/group-frames';

const W = 240;
const H = 70;
const OPTS: FrameOptions = { padding: 16, nodeGap: 40, rowStep: 190, insetStep: 6 };
/** Invented layout helper: column c, row r at nodesep 40 / ranksep 120. */
const at = (id: string, col: number, row: number, dx = 0): FrameNode => ({
  id, x: col * (W + 40) + dx, y: row * 190, width: W, height: H,
});
const frames = (nodes: FrameNode[], groups: Array<{ id: string; memberIds: string[] }>) => computeGroupFrames(nodes, groups, OPTS);
const ids = (f: { memberIds: string[] }) => f.memberIds;

describe('computeGroupFrames', () => {
  it('adjacent siblings share one frame (bbox + padding)', () => {
    const nodes = [at('a', 0, 1), at('b', 1, 1), at('c', 2, 1)];
    const [f, ...rest] = frames(nodes, [{ id: 'g', memberIds: ['a', 'b', 'c'] }]);
    expect(rest).toEqual([]);
    expect(ids(f)).toEqual(['a', 'b', 'c']);
    expect(f).toMatchObject({ x: -16, y: 190 - 16, width: 3 * W + 2 * 40 + 32, height: H + 32, label: 'full', groupMemberCount: 3, level: 1 });
  });

  it('a couple with a partner gap is one frame', () => {
    const nodes = [at('h', 0, 0), { ...at('w', 0, 0), x: W + 40 }];
    expect(frames(nodes, [{ id: 'g', memberIds: ['h', 'w'] }])).toHaveLength(1);
  });

  it('parent and child one generation apart with horizontal overlap join; without overlap they do not', () => {
    const joined = frames([at('p', 0, 0), at('c', 0, 1, 100)], [{ id: 'g', memberIds: ['p', 'c'] }]);
    expect(joined).toHaveLength(1);
    expect(ids(joined[0])).toEqual(['c', 'p']);
    const apart = frames([at('p', 0, 0), at('c', 3, 1)], [{ id: 'g', memberIds: ['p', 'c'] }]);
    expect(apart).toHaveLength(2);
  });

  it('members in two distant clusters give two frames; the larger one has the full label', () => {
    const nodes = [at('a', 0, 2), at('b', 1, 2), at('c', 2, 2), at('x', 8, 2), at('y', 9, 2)];
    const out = frames(nodes, [{ id: 'g', memberIds: ['a', 'b', 'c', 'x', 'y'] }]);
    expect(out).toHaveLength(2);
    const big = out.find((f) => ids(f).includes('a'))!;
    const small = out.find((f) => ids(f).includes('x'))!;
    expect(big.label).toBe('full');
    expect(small.label).toBe('name');
    expect(small.groupMemberCount).toBe(5);
    expect(new Set(out.map((f) => f.key)).size).toBe(2);
  });

  it('a non-member between two members on one row splits the frame at that node', () => {
    const nodes = [at('a', 0, 0), at('b', 1, 0), at('stranger', 2, 0), at('c', 3, 0), at('d', 4, 0)];
    const out = frames(nodes, [{ id: 'g', memberIds: ['a', 'b', 'c', 'd'] }]);
    expect(out).toHaveLength(2);
    expect(out.map(ids).sort()).toEqual([['a', 'b'], ['c', 'd']]);
    for (const f of out) {
      // never covers the stranger's centre
      const cx = 2 * (W + 40) + W / 2;
      expect(cx > f.x && cx < f.x + f.width).toBe(false);
    }
  });

  it('a non-member in another row inside the bbox splits the piece into per-row runs', () => {
    // a,b on row 0; c on row 1 under a; stranger on row 0 between? no: stranger at row 1 col 1 (inside bbox of a,b,c).
    const nodes = [at('a', 0, 0), at('b', 1, 0), at('c', 0, 1), at('s', 1, 1)];
    const out = frames(nodes, [{ id: 'g', memberIds: ['a', 'b', 'c'] }]);
    expect(out.map(ids).sort()).toEqual([['a', 'b'], ['c']]);
  });

  it('ignores members that have no node (hidden by filters or collapse)', () => {
    const out = frames([at('a', 0, 0), at('b', 1, 0)], [{ id: 'g', memberIds: ['a', 'b', 'gone1', 'gone2'] }]);
    expect(out).toHaveLength(1);
    expect(out[0].groupMemberCount).toBe(2);
    expect(frames([at('a', 0, 0)], [{ id: 'g', memberIds: ['gone'] }])).toEqual([]);
  });

  it('nested groups: the inner frame is drawn after (over) the outer, and the outer grows to keep both borders visible', () => {
    const nodes = [at('a', 0, 0), at('b', 1, 0), at('c', 2, 0)];
    const out = frames(nodes, [
      { id: 'outer', memberIds: ['a', 'b', 'c'] },
      { id: 'inner', memberIds: ['b'] },
    ]);
    expect(out.map((f) => f.groupId)).toEqual(['outer', 'inner']); // bottom to top
    const [outer, inner] = out;
    expect(outer.level).toBe(2);
    expect(inner.level).toBe(1);
    expect(outer.x).toBeLessThan(-16); // grew by insetStep
    expect(outer.x + outer.width).toBeGreaterThan(inner.x + inner.width + 5);
    expect(outer.y).toBeLessThan(inner.y);
  });

  it('a person can be in several groups: each group gets its own frame', () => {
    const nodes = [at('a', 0, 0), at('b', 1, 0)];
    const out = frames(nodes, [{ id: 'g1', memberIds: ['a', 'b'] }, { id: 'g2', memberIds: ['b'] }]);
    expect(out.map((f) => f.groupId).sort()).toEqual(['g1', 'g2']);
  });

  it('never moves or mutates the input nodes and is deterministic', () => {
    const nodes = [at('a', 0, 0), at('b', 1, 0)];
    const copy = JSON.parse(JSON.stringify(nodes));
    const a = frames(nodes, [{ id: 'g', memberIds: ['b', 'a'] }]);
    const b = frames([...nodes].reverse(), [{ id: 'g', memberIds: ['a', 'b'] }]);
    expect(nodes).toEqual(copy);
    expect(a).toEqual(b);
  });
});

describe('placeChips', () => {
  const size = () => ({ width: 100, height: 20 });
  const overlap = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    a.x < b.x + 100 && b.x < a.x + 100 && a.y < b.y + 20 && b.y < a.y + 20;

  it('two nested pieces with the same top-left get side-by-side chips', () => {
    const nodes = [at('a', 0, 1), at('b', 1, 1), at('c', 2, 1)];
    const out = frames(nodes, [{ id: 'big', memberIds: ['a', 'b', 'c'] }, { id: 'small', memberIds: ['a'] }]);
    expect(out).toHaveLength(2);
    const [first, second] = placeChips(out, size);
    expect(first.x).toBe(out[0].x + 12);
    expect(second.x).toBeGreaterThan(first.x + 100);
    expect(overlap(first, second)).toBe(false);
  });

  it('two groups on exactly the same member never overlap', () => {
    const out = frames([at('a', 0, 0)], [{ id: 'g1', memberIds: ['a'] }, { id: 'g2', memberIds: ['a'] }]);
    expect(out).toHaveLength(2);
    const [c1, c2] = placeChips(out, size);
    expect(overlap(c1, c2)).toBe(false);
  });

  it('wraps up one chip height when the next spot runs past the frame edge', () => {
    const out = frames([at('a', 0, 0)], [{ id: 'g1', memberIds: ['a'] }, { id: 'g2', memberIds: ['a'] }, { id: 'g3', memberIds: ['a'] }]);
    const chips = placeChips(out, () => ({ width: 120, height: 20 }));
    for (let i = 0; i < chips.length; i++) for (let j = i + 1; j < chips.length; j++) {
      const a = chips[i], b = chips[j];
      expect(a.x < b.x + 120 && b.x < a.x + 120 && a.y < b.y + 20 && b.y < a.y + 20).toBe(false);
    }
    expect(Math.min(...chips.map((c) => c.y))).toBeLessThan(out[0].y - 10);
  });
});
