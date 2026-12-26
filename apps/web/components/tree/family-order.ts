/**
 * Left-to-right order of the couples in each row of the family layout.
 *
 * Finding the order with the fewest crossing lines is NP-hard, and a sweep
 * from one starting order easily gets stuck: on a real tree of four families
 * joined by two marriages it left a daughter far from her six siblings, with
 * other families' lines in between, though the tree can be drawn with no
 * crossing at all. So this module
 *
 * 1. builds several starting orders. One goes down from the top. The others
 *    walk the kinship graph from a couple outward ({@link kinWalk}): the left
 *    partner's family goes to their left, the right partner's to their right,
 *    so two families joined by a marriage start out side by side. (Mařík,
 *    "Multitree-like Graph Layering Crossing Optimization", 2019, also orders
 *    genealogical graphs by walking a spanning tree.)
 * 2. improves each with barycenter sweeps, followed by swaps of neighbours for
 *    as long as a swap removes a crossing (the "transpose" step of Gansner et
 *    al., "A Technique for Drawing Directed Graphs", 1993).
 * 3. turns couples and moves married-in spouses to the outside of a sibling
 *    group where that helps.
 * 4. keeps the best result: fewest crossings and strangers between siblings,
 *    then fewest couples turned from mother-left, then fewest siblings out of
 *    birth order.
 *
 * Deterministic: the same tree always gets the same order.
 */

export interface Family {
  parents: number[];
  children: number[];
}

/** The whole tree, shared by all of its connected components. */
export interface OrderContext {
  personCount: number;
  families: Family[];
  /** Families each person is a child of. */
  parentFamiliesOf: number[][];
  /** Families each person is a parent in. */
  familiesAsParent: number[][];
  unitOf: Int32Array;
  /** People of each unit, left to right (mother left of father). */
  unitMembers: number[][];
}

export interface UnitOrder {
  /** Units per row, top row first, left to right. */
  layers: number[][];
  /** Units whose partners swapped sides, with their new inner order. */
  turned: Map<number, number[]>;
}

interface Score {
  /** Crossing lines, plus strangers standing between two siblings. */
  tangles: number;
  turned: number;
  /** Neighbouring siblings with the younger one on the left. */
  outOfOrder: number;
}

const MAX_SWEEPS = 16;
/** Give up after this many sweeps without a better order. */
const STALE_SWEEPS = 4;
const MAX_SWAP_PASSES = 8;
/** Above this many units, try fewer starting orders to keep the layout fast. */
const LARGE_COMPONENT = 600;

/** Negative when `a` is the better order. */
const compareScores = (a: Score, b: Score) =>
  a.tangles - b.tangles || a.turned - b.turned || a.outOfOrder - b.outOfOrder;

/** Inversions between edges (a = upper position, b = lower position). */
function countCrossings(pairs: Array<[number, number]>): number {
  if (pairs.length < 2) return 0;
  pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  // Rank-compress b, then count inversions with a Fenwick tree.
  const bs = Array.from(new Set(pairs.map((p) => p[1]))).sort((x, y) => x - y);
  const rankOf = new Map(bs.map((b, i) => [b, i + 1]));
  const tree = new Int32Array(bs.length + 1);
  let crossings = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    const r = rankOf.get(pairs[i][1])!;
    // Earlier edges whose b is strictly greater cross this one, unless they
    // share this edge's a (then they were sorted by b and cannot invert).
    let notGreater = 0;
    for (let j = r; j > 0; j -= j & -j) notGreater += tree[j];
    crossings += i - notGreater;
    for (let j = r; j <= bs.length; j += j & -j) tree[j] += 1;
  }
  return crossings;
}

/** Pairs (x from `left`, y from `right`) with x > y. Both sorted ascending. */
function inversions(left: number[], right: number[]): number {
  let count = 0;
  let j = 0;
  for (const x of left) {
    while (j < right.length && right[j] < x) j += 1;
    count += j;
  }
  return count;
}

/**
 * Returns a function that orders one connected component. `rank` holds the row
 * of each unit, starting at 0 for the component's top row.
 */
export function createUnitOrderer(ctx: OrderContext) {
  const { families, parentFamiliesOf, familiesAsParent, unitOf } = ctx;
  // Position of each person in their row, scaled to 0..1 so that rows of
  // different lengths compare.
  const pos = new Float64Array(ctx.personCount);
  // Index of each unit in its row.
  const slot = new Int32Array(ctx.unitMembers.length);
  // Inner order of each unit in the order being worked on.
  const members = ctx.unitMembers.slice();

  const parentUnitOf = (f: number) => unitOf[families[f].parents[0]];

  /** Units of the children of `u`, eldest first, one entry per unit. */
  const childUnits = (u: number): Array<{ unit: number; person: number }> => {
    const out: Array<{ unit: number; person: number }> = [];
    const seen = new Set<number>([u]);
    for (const m of members[u]) {
      for (const f of familiesAsParent[m]) {
        for (const c of families[f].children) {
          if (seen.has(unitOf[c])) continue;
          seen.add(unitOf[c]);
          out.push({ unit: unitOf[c], person: c });
        }
      }
    }
    return out;
  };

  return function orderUnits(units: number[], rank: Int32Array, rows: number): UnitOrder {
    const rowsOf = (sequence: number[]) => {
      const layers: number[][] = Array.from({ length: rows }, () => []);
      for (const u of sequence) layers[rank[u]].push(u);
      return layers;
    };

    /** Depth-first from the top, children eldest first: a plain descendant
     *  tree starts out untangled. */
    const topDown = (): number[] => {
      const sequence: number[] = [];
      const placed = new Set<number>();
      const visit = (root: number) => {
        const stack = [root];
        while (stack.length) {
          const u = stack.pop()!;
          if (placed.has(u)) continue;
          placed.add(u);
          sequence.push(u);
          const next = childUnits(u);
          for (let k = next.length - 1; k >= 0; k -= 1) stack.push(next[k].unit);
        }
      };
      for (const u of units) if (members[u].every((m) => !parentFamiliesOf[m].length)) visit(u);
      for (const u of units) visit(u);
      return sequence;
    };

    /**
     * Walks the kinship graph outward from `start` and writes the units down
     * from left to right: a unit's descendants under it, its siblings around
     * it, and where both partners have parents in the tree, the left partner's
     * family before it and the right partner's after it. `spread` puts the
     * families of both partners on the outer side once the walk has gone to
     * one side, which suits trees where those families have many descendants.
     */
    const kinWalk = (start: number, spread: boolean): number[] => {
      type Task = { unit: number; side: -1 | 0 | 1; emit?: true };
      const sequence: number[] = [];
      const seen = new Set<number>();
      const openParents = (u: number) => {
        const out: Array<{ unit: number; index: number }> = [];
        members[u].forEach((m, index) => {
          for (const f of parentFamiliesOf[m]) {
            const p = parentUnitOf(f);
            if (!seen.has(p) && !out.some((x) => x.unit === p)) out.push({ unit: p, index });
          }
        });
        return out;
      };
      // Children of `u`, except that one whose partner's family is still to
      // come goes to the end of the row on that partner's side: next to it.
      const children = (u: number) =>
        childUnits(u)
          .map((c, i) => {
            const own = members[c.unit].indexOf(c.person);
            const inLaws = openParents(c.unit).find((p) => p.unit !== u && p.index !== own);
            return { ...c, i, side: inLaws ? Math.sign(inLaws.index - own) : 0 };
          })
          .sort((a, b) => a.side - b.side || a.i - b.i);
      const down = (u: number, side: -1 | 0 | 1): Task[] => children(u).map((c) => ({ unit: c.unit, side }));

      const stack: Task[] = [{ unit: start, side: 0 }];
      while (stack.length) {
        const task = stack.pop()!;
        const { unit, side } = task;
        if (task.emit) {
          sequence.push(unit);
          continue;
        }
        if (seen.has(unit)) continue;
        seen.add(unit);
        let run: Task[] = [{ unit, side, emit: true }, ...down(unit, side)];
        let at = unit;
        for (;;) {
          const above = openParents(at);
          if (above.length === 0) break;
          if (above.length === 1) {
            // One family above: its other children go around this one.
            const parent = above[0].unit;
            const siblings = down(parent, side);
            const here = siblings.findIndex((t) => t.unit === at);
            seen.add(parent);
            run = [
              { unit: parent, side, emit: true },
              ...siblings.slice(0, Math.max(0, here)),
              ...run,
              ...siblings.slice(here + 1),
            ];
            at = parent;
            continue;
          }
          // Two families meet in this marriage.
          const middle = (members[at].length - 1) / 2;
          let left = above.filter((p) => p.index < middle);
          let right = above.filter((p) => p.index >= middle);
          if (!left.length || !right.length) {
            left = above.slice(0, above.length >> 1);
            right = above.slice(above.length >> 1);
          }
          const l: Task[] = left.map((p) => ({ unit: p.unit, side: -1 }));
          const r: Task[] = right.map((p) => ({ unit: p.unit, side: 1 }));
          if (spread && side === -1) run = [...r, ...l, ...run];
          else if (spread && side === 1) run = [...run, ...r, ...l];
          else run = [...l, ...run, ...r];
          break;
        }
        for (let k = run.length - 1; k >= 0; k -= 1) stack.push(run[k]);
      }
      return sequence;
    };

    let layers: number[][] = [];
    const refreshRow = (r: number) => {
      const layer = layers[r];
      let count = 0;
      for (const u of layer) count += members[u].length;
      let k = 0;
      layer.forEach((u, i) => {
        slot[u] = i;
        for (const m of members[u]) {
          pos[m] = (k + 0.5) / count;
          k += 1;
        }
      });
    };
    const refresh = () => {
      for (let r = 0; r < rows; r += 1) refreshRow(r);
    };

    const familyPos = (f: number) => {
      const ps = families[f].parents;
      let s = 0;
      for (const p of ps) s += pos[p];
      return s / ps.length;
    };
    const unitPos = (u: number) => {
      let s = 0;
      for (const m of members[u]) s += pos[m];
      return s / members[u].length;
    };
    const birthIndex = (u: number) => {
      for (const m of members[u]) {
        const f = parentFamiliesOf[m][0];
        if (f !== undefined) return families[f].children.indexOf(m);
      }
      return 0;
    };

    const eachFamily = (r: number, visit: (f: number) => void) => {
      for (const u of layers[r]) {
        for (const m of members[u]) {
          for (const f of familiesAsParent[m]) if (families[f].parents[0] === m) visit(f); // once per family
        }
      }
    };
    const countTangles = () => {
      let total = 0;
      for (let r = 0; r < rows - 1; r += 1) {
        const pairs: Array<[number, number]> = [];
        eachFamily(r, (f) => {
          const at = familyPos(f);
          let first = Infinity;
          let last = -1;
          const own = new Set<number>();
          for (const c of families[f].children) {
            const cu = unitOf[c];
            if (rank[cu] !== r + 1) continue;
            pairs.push([at, pos[c]]);
            own.add(cu);
            first = Math.min(first, slot[cu]);
            last = Math.max(last, slot[cu]);
          }
          if (own.size > 1) total += last - first + 1 - own.size;
        });
        total += countCrossings(pairs);
      }
      return total;
    };
    const score = (turned: number): Score => {
      let outOfOrder = 0;
      for (let r = 0; r < rows - 1; r += 1) {
        eachFamily(r, (f) => {
          const xs = families[f].children.filter((c) => rank[unitOf[c]] === r + 1).map((c) => pos[c]);
          for (let i = 1; i < xs.length; i += 1) if (xs[i] < xs[i - 1]) outOfOrder += 1;
        });
      }
      return { tangles: countTangles(), turned, outOfOrder };
    };

    const sortRow = (r: number, key: (u: number) => number) => {
      const keyed = layers[r].map((u, i) => ({ u, k: key(u), b: birthIndex(u), i }));
      keyed.sort((x, y) => x.k - y.k || x.b - y.b || x.i - y.i);
      layers[r] = keyed.map((x) => x.u);
      refreshRow(r);
    };
    const keyFromParents = (u: number) => {
      let s = 0;
      let c = 0;
      for (const m of members[u]) {
        for (const f of parentFamiliesOf[m]) {
          if (rank[parentUnitOf(f)] >= rank[u]) continue;
          s += familyPos(f);
          c += 1;
        }
      }
      return c ? s / c : unitPos(u);
    };
    const keyFromChildren = (u: number) => {
      let s = 0;
      let c = 0;
      for (const m of members[u]) {
        for (const f of familiesAsParent[m]) {
          for (const ch of families[f].children) {
            if (rank[unitOf[ch]] <= rank[u]) continue;
            s += pos[ch];
            c += 1;
          }
        }
      }
      return c ? s / c : unitPos(u);
    };

    /** Swap neighbours for as long as that removes a crossing. */
    const swapNeighbours = () => {
      const byValue = (a: number, b: number) => a - b;
      const linesUp = (u: number, r: number) => {
        const out: number[] = [];
        for (const m of members[u]) {
          for (const f of parentFamiliesOf[m]) if (rank[parentUnitOf(f)] === r - 1) out.push(familyPos(f));
        }
        return out.sort(byValue);
      };
      const linesDown = (u: number, r: number) => {
        const out: number[] = [];
        const done = new Set<number>();
        for (const m of members[u]) {
          for (const f of familiesAsParent[m]) {
            if (done.has(f)) continue;
            done.add(f);
            for (const c of families[f].children) if (rank[unitOf[c]] === r + 1) out.push(pos[c]);
          }
        }
        return out.sort(byValue);
      };
      for (let pass = 0; pass < MAX_SWAP_PASSES; pass += 1) {
        let swapped = false;
        for (let r = 0; r < rows; r += 1) {
          const layer = layers[r];
          if (layer.length < 2) continue;
          // The rows above and below don't move while this one is worked on.
          const lines = layer.map((u) => ({ u, up: linesUp(u, r), down: linesDown(u, r) }));
          let rowSwapped = false;
          for (let i = 0; i + 1 < lines.length; i += 1) {
            const a = lines[i];
            const b = lines[i + 1];
            const now = inversions(a.up, b.up) + inversions(a.down, b.down);
            if (now === 0) continue;
            if (inversions(b.up, a.up) + inversions(b.down, a.down) < now) {
              lines[i] = b;
              lines[i + 1] = a;
              rowSwapped = true;
            }
          }
          if (rowSwapped) {
            layers[r] = lines.map((l) => l.u);
            refreshRow(r);
            swapped = true;
          }
        }
        if (!swapped) break;
      }
    };

    const copy = () => layers.map((l) => l.slice());

    const sweep = () => {
      let best = countTangles();
      let bestLayers = copy();
      let stale = 0;
      const keepIfBetter = () => {
        const tangles = countTangles();
        if (tangles >= best) return false;
        best = tangles;
        bestLayers = copy();
        return true;
      };
      for (let k = 0; k < MAX_SWEEPS && best > 0 && stale < STALE_SWEEPS; k += 1) {
        if (k % 2 === 0) for (let r = 1; r < rows; r += 1) sortRow(r, keyFromParents);
        else for (let r = rows - 2; r >= 0; r -= 1) sortRow(r, keyFromChildren);
        let better = keepIfBetter();
        swapNeighbours();
        better = keepIfBetter() || better;
        stale = better ? 0 : stale + 1;
      }
      layers = bestLayers;
      refresh();
    };

    /** Apply a change to the order, and take it back if it adds tangles. */
    const attempt = (change: () => boolean) => {
      const before = countTangles();
      const saved = copy();
      if (!change()) return;
      refresh();
      if (countTangles() <= before) return;
      layers = saved;
      refresh();
    };

    // A couple whose partners both have parents in the tree: if the usual
    // mother-left order puts each partner on the far side from their own
    // family, the two sibling lines cross and overlap on the same row, and
    // the reader can't tell whose children they are. Turn the couple round
    // so each partner stands on their family's side.
    const turnCouples = (): number => {
      const familyAbove = (m: number, r: number): number | null => {
        let s = 0;
        let c = 0;
        for (const f of parentFamiliesOf[m]) {
          if (rank[parentUnitOf(f)] >= r) continue;
          s += familyPos(f);
          c += 1;
        }
        return c ? s / c : null;
      };
      let turned = 0;
      for (let r = 1; r < rows; r += 1) {
        for (const u of layers[r]) {
          if (members[u].length !== 2) continue;
          const [left, right] = members[u];
          const leftFamily = familyAbove(left, r);
          const rightFamily = familyAbove(right, r);
          if (leftFamily === null || rightFamily === null || leftFamily <= rightFamily) continue;
          members[u] = [right, left];
          turned += 1;
        }
      }
      refresh();
      // The children were ordered for the couple's old order: a partner's
      // children from another relationship now sit on the wrong side. Sort
      // the rows below once more.
      if (turned) {
        attempt(() => {
          for (let r = 1; r < rows; r += 1) sortRow(r, keyFromParents);
          return true;
        });
      }
      return turned;
    };

    // A spouse who married into a sibling group stands on the outside of it,
    // not between two siblings: there the parents' line runs over the
    // spouse's card and reads as if they were a child too. Inside each run
    // of siblings, a sibling whose spouse stands on their right goes last
    // and one whose spouse stands on their left goes first.
    const spousesOutside = () => {
      const siblingGroup = (u: number): { f: number; side: number } | null => {
        const list = members[u];
        let found: { f: number; index: number } | null = null;
        for (let k = 0; k < list.length; k += 1) {
          const f = parentFamiliesOf[list[k]].find((pf) => rank[parentUnitOf(pf)] < rank[u]);
          if (f === undefined) continue;
          if (found) return null; // both partners have parents here
          found = { f, index: k };
        }
        if (!found) return null;
        const side = list.length === 1 ? 0 : found.index === 0 ? 1 : found.index === list.length - 1 ? -1 : 0;
        return { f: found.f, side };
      };
      attempt(() => {
        let changed = false;
        for (let r = 1; r < rows; r += 1) {
          const layer = layers[r];
          const groups = layer.map(siblingGroup);
          let start = 0;
          while (start < layer.length) {
            const head = groups[start];
            let end = start + 1;
            while (end < layer.length && head && groups[end]?.f === head.f) end += 1;
            if (head && end - start > 1) {
              const run = layer.slice(start, end).map((u, i) => ({ u, side: groups[start + i]!.side, i }));
              run.sort((a, b) => a.side - b.side || a.i - b.i);
              run.forEach((x, i) => {
                if (layer[start + i] !== x.u) changed = true;
                layer[start + i] = x.u;
              });
            }
            start = end;
          }
        }
        return changed;
      });
    };

    // Where to start walking: from a marriage that joins two families, the
    // youngest generation first, since most of the tree hangs off it.
    const joins = units
      .filter((u) => members[u].filter((m) => parentFamiliesOf[m].length).length > 1)
      .sort((a, b) => rank[b] - rank[a]);
    const starts: Array<() => number[]> = [topDown];
    const large = units.length > LARGE_COMPONENT;
    const seeds = joins.length ? [joins[0], joins[joins.length >> 1]] : [units[0]];
    for (const seed of new Set(large ? seeds.slice(0, 1) : seeds)) {
      starts.push(() => kinWalk(seed, false), () => kinWalk(seed, true));
    }

    let best: { score: Score; layers: number[][]; turned: Map<number, number[]> } | null = null;
    const tried = new Set<string>();
    for (const start of starts) {
      layers = rowsOf(start());
      const key = layers.map((l) => l.join()).join('|');
      if (tried.has(key)) continue;
      tried.add(key);
      refresh();
      sweep();
      const turnedCount = turnCouples();
      spousesOutside();
      const result = score(turnedCount);
      if (!best || compareScores(result, best.score) < 0) {
        const turned = new Map<number, number[]>();
        for (const u of units) if (members[u] !== ctx.unitMembers[u]) turned.set(u, members[u]);
        best = { score: result, layers: copy(), turned };
      }
      // The next start begins with every couple the usual way round.
      for (const u of units) members[u] = ctx.unitMembers[u];
      if (best.score.tangles + best.score.turned + best.score.outOfOrder === 0) break;
    }
    return { layers: best!.layers, turned: best!.turned };
  };
}
