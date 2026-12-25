import type { Edge, Node } from '@xyflow/react';
import { packClusters, type PackItem } from './cluster-pack';

/**
 * Layered layout for family trees, built around couples instead of single
 * people. Used when genealogical ordering is on (the default).
 *
 * 1. Ranks. Partners share a rank (they form one "unit"); a child sits at
 *    least one rank below each parent. Ranks come from a longest-path pass
 *    from the top, then a pass that pulls every unit down to just above its
 *    nearest children, so a married-in spouse's parents sit right above them
 *    instead of at the top of the drawing. A sibling with no children of
 *    their own moves down to the row of their siblings. A unit that is nobody's child
 *    and nobody's parent (a spouse who married in, childless) shares the
 *    rank of their partner because they are in the same unit.
 * 2. Order. Units are ordered within each rank by alternating barycenter
 *    sweeps over the family edges (parents' connector ↔ children). Siblings
 *    share a key, so they stay together, eldest on the left. The sweep with
 *    the fewest crossings wins.
 * 3. Coordinates. Each rank solves a weighted least-squares problem: every
 *    unit wants its parents' midpoint above it and its own children centred
 *    below it (a sibling group pulls on its parents as hard as the parents
 *    pull on it), subject to keeping the order and the minimum gaps. With the
 *    gaps folded into the variables that is isotonic regression, solved
 *    exactly by pool-adjacent-violators. Ranks are relaxed top-down and
 *    bottom-up until nothing moves.
 *
 * Connected components are laid out separately, then packed as rectangles
 * (see cluster-pack.ts): the largest one stays at the origin, the rest are
 * shelf-packed beside and below it toward a viewport-like aspect ratio
 * instead of one long row. People with no relatives in the tree form one
 * more block, packed like a small cluster. Unrelated clusters are not
 * generation-aligned with the main tree; stable order is by each cluster's
 * earliest person in the input.
 *
 * Inside a unit, a woman stands left of a man (the app's mother-left
 * convention); a person with several partners stands between them. The
 * one exception: when both partners have parents in the tree and that order
 * would cross their two family lines, each partner stands on the side of
 * their own family instead.
 *
 * Pure: returns new nodes with positions; does not mutate the input.
 */

export interface FamilyLayoutDims {
  width: number;
  height: number;
  partnerGap: number;
  nodesep: number;
  ranksep: number;
  marginx?: number;
  marginy?: number;
  /** Target width / height of the drawing when packing clusters. Default 1.6. */
  aspectRatio?: number;
}

type Sex = 'M' | 'F' | 'U' | undefined;

interface Family {
  parents: number[];
  children: number[];
}

const MAX_ORDER_SWEEPS = 16;
const MAX_COORD_ITERATIONS = 80;

function sexRank(sex: Sex): number {
  if (sex === 'F') return 0;
  if (sex === 'M') return 2;
  return 1;
}

/** Union-find with path halving. */
function makeUnionFind(n: number) {
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  return { find, union };
}

/**
 * Weighted isotonic (non-decreasing) regression by pool-adjacent-violators.
 * Returns the fitted values in input order.
 */
export function isotonicFit(values: number[], weights: number[]): number[] {
  const blockValue: number[] = [];
  const blockWeight: number[] = [];
  const blockLength: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    blockValue.push(values[i]);
    blockWeight.push(weights[i]);
    blockLength.push(1);
    while (
      blockValue.length > 1 &&
      blockValue[blockValue.length - 2] > blockValue[blockValue.length - 1]
    ) {
      const v2 = blockValue.pop()!;
      const w2 = blockWeight.pop()!;
      const l2 = blockLength.pop()!;
      const last = blockValue.length - 1;
      const w1 = blockWeight[last];
      blockValue[last] = (blockValue[last] * w1 + v2 * w2) / (w1 + w2);
      blockWeight[last] = w1 + w2;
      blockLength[last] += l2;
    }
  }
  const out: number[] = [];
  for (let b = 0; b < blockValue.length; b += 1) {
    for (let k = 0; k < blockLength[b]; k += 1) out.push(blockValue[b]);
  }
  return out;
}

/** Inversions between edges (a = upper position, b = lower position). */
function countCrossings(pairs: Array<[number, number]>): number {
  if (pairs.length < 2) return 0;
  pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  // Rank-compress b, then count inversions with a Fenwick tree.
  const bs = Array.from(new Set(pairs.map((p) => p[1]))).sort((x, y) => x - y);
  const rankOf = new Map(bs.map((b, i) => [b, i + 1]));
  const tree = new Int32Array(bs.length + 1);
  let crossings = 0;
  let seen = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    const r = rankOf.get(pairs[i][1])!;
    // Earlier edges whose b is strictly greater cross this one, unless they
    // share this edge's a (then they were sorted by b and cannot invert).
    let notGreater = 0;
    for (let j = r; j > 0; j -= j & -j) notGreater += tree[j];
    crossings += seen - notGreater;
    for (let j = r; j <= bs.length; j += j & -j) tree[j] += 1;
    seen += 1;
  }
  return crossings;
}

export function layoutFamilies(
  nodes: Node[],
  edges: Edge[],
  dims: FamilyLayoutDims,
): Node[] {
  const n = nodes.length;
  if (n === 0) return nodes;
  const { width, height, partnerGap, nodesep, ranksep } = dims;
  const marginx = dims.marginx ?? 40;
  const marginy = dims.marginy ?? 40;
  const familyGap = nodesep * 2;

  const indexOf = new Map(nodes.map((node, i) => [node.id, i] as const));
  const sexOf = (i: number): Sex => (nodes[i].data as { sex?: Sex } | undefined)?.sex;

  // ---- Partners and families --------------------------------------------
  const partners: number[][] = Array.from({ length: n }, () => []);
  const addPartner = (a: number, b: number) => {
    if (a === b || partners[a].includes(b)) return;
    partners[a].push(b);
    partners[b].push(a);
  };
  for (const e of edges) {
    if (e.type !== 'partner') continue;
    const a = indexOf.get(e.source);
    const b = indexOf.get(e.target);
    if (a !== undefined && b !== undefined) addPartner(a, b);
  }

  const families: Family[] = [];
  const familyByKey = new Map<string, number>();
  const parentFamiliesOf: number[][] = Array.from({ length: n }, () => []);
  const familiesAsParent: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    if (e.type !== 'parentChild') continue;
    const s = indexOf.get(e.source);
    const t = indexOf.get(e.target);
    if (s === undefined || t === undefined || s === t) continue;
    const data = e.data as { familyId?: string; coParentId?: string } | undefined;
    const co = data?.coParentId !== undefined ? indexOf.get(data.coParentId) : undefined;
    const coParent = co !== undefined && co !== s && co !== t ? co : undefined;
    const key = data?.familyId ?? `${s}|${coParent ?? ''}`;
    let f = familyByKey.get(key);
    if (f === undefined) {
      f = families.length;
      familyByKey.set(key, f);
      const parents = coParent !== undefined ? [s, coParent] : [s];
      families.push({ parents, children: [] });
      for (const p of parents) familiesAsParent[p].push(f);
      if (coParent !== undefined) addPartner(s, coParent);
    }
    const fam = families[f];
    if (fam.parents.includes(t) || fam.children.includes(t)) continue;
    fam.children.push(t);
    parentFamiliesOf[t].push(f);
  }

  // ---- Units: partner groups ---------------------------------------------
  const partnerSets = makeUnionFind(n);
  for (let a = 0; a < n; a += 1) for (const b of partners[a]) partnerSets.union(a, b);
  const unitOf = new Int32Array(n);
  const unitMembersRaw: number[][] = [];
  const unitIdByRoot = new Map<number, number>();
  for (let i = 0; i < n; i += 1) {
    const root = partnerSets.find(i);
    let u = unitIdByRoot.get(root);
    if (u === undefined) {
      u = unitMembersRaw.length;
      unitIdByRoot.set(root, u);
      unitMembersRaw.push([]);
    }
    unitOf[i] = u;
    unitMembersRaw[u].push(i);
  }
  const U = unitMembersRaw.length;

  // Order inside a unit: mother left of father; a chain of partners runs
  // end to end so each person stands next to the partners they married.
  const unitMembers = unitMembersRaw.map((members) => {
    if (members.length === 1) return members;
    if (members.length === 2) {
      const [a, b] = members;
      return sexRank(sexOf(a)) <= sexRank(sexOf(b)) ? [a, b] : [b, a];
    }
    const inUnit = new Set(members);
    const start =
      members.find((m) => partners[m].filter((p) => inUnit.has(p)).length === 1) ?? members[0];
    const ordered: number[] = [];
    const visited = new Set<number>();
    const stack = [start];
    while (stack.length) {
      const m = stack.pop()!;
      if (visited.has(m)) continue;
      visited.add(m);
      ordered.push(m);
      const next = partners[m].filter((p) => inUnit.has(p) && !visited.has(p)).sort((x, y) => y - x);
      stack.push(...next);
    }
    for (const m of members) if (!visited.has(m)) ordered.push(m);
    return ordered;
  });
  const offsetInUnit = new Float64Array(n);
  const unitWidth = new Float64Array(U);
  for (let u = 0; u < U; u += 1) {
    unitMembers[u].forEach((m, k) => {
      offsetInUnit[m] = k * (width + partnerGap);
    });
    const len = unitMembers[u].length;
    unitWidth[u] = len * width + (len - 1) * partnerGap;
  }

  // ---- Ranks --------------------------------------------------------------
  const unitChildren: number[][] = Array.from({ length: U }, () => []);
  const unitParents: number[][] = Array.from({ length: U }, () => []);
  {
    const seen = new Set<number>();
    for (const fam of families) {
      const pu = unitOf[fam.parents[0]];
      for (const c of fam.children) {
        const cu = unitOf[c];
        if (cu === pu) continue; // partnered with their own parent/child: bad data
        const key = pu * U + cu;
        if (seen.has(key)) continue;
        seen.add(key);
        unitChildren[pu].push(cu);
        unitParents[cu].push(pu);
      }
    }
  }
  // Topological order (Kahn). On a cycle — impossible in a valid family
  // tree, but possible in data — release the stuck unit with the fewest
  // unprocessed parents and ignore those edges for ranking.
  const topoPos = new Int32Array(U).fill(-1);
  const topo: number[] = [];
  {
    const indeg = Int32Array.from(unitParents, (ps) => ps.length);
    const queue: number[] = [];
    for (let u = 0; u < U; u += 1) if (indeg[u] === 0) queue.push(u);
    let head = 0;
    while (topo.length < U) {
      if (head === queue.length) {
        let pick = -1;
        for (let u = 0; u < U; u += 1) {
          if (topoPos[u] === -1 && (pick === -1 || indeg[u] < indeg[pick])) pick = u;
        }
        indeg[pick] = 0;
        queue.push(pick);
      }
      const u = queue[head++];
      if (topoPos[u] !== -1) continue;
      topoPos[u] = topo.length;
      topo.push(u);
      for (const c of unitChildren[u]) {
        if (topoPos[c] === -1 && --indeg[c] === 0) queue.push(c);
      }
    }
  }
  const forward = (from: number, to: number) => topoPos[from] < topoPos[to];
  const rank = new Int32Array(U);
  for (const u of topo) {
    let r = 0;
    for (const p of unitParents[u]) if (forward(p, u)) r = Math.max(r, rank[p] + 1);
    rank[u] = r;
  }
  const pullDown = () => {
    for (let k = topo.length - 1; k >= 0; k -= 1) {
      const u = topo[k];
      let nearest = Infinity;
      for (const c of unitChildren[u]) if (forward(u, c)) nearest = Math.min(nearest, rank[c]);
      if (nearest !== Infinity) rank[u] = Math.max(rank[u], nearest - 1);
    }
  };
  pullDown();
  // Siblings belong on one row. A sibling with no children of their own
  // would otherwise stay right under the parents while a sibling with
  // descendants is pulled further down, and the parents' line to the lower
  // one runs behind the cards in between. Move the childless one down to
  // their lowest sibling, then let the parents follow.
  for (let pass = 0; pass < 4; pass += 1) {
    let moved = false;
    for (let u = 0; u < U; u += 1) {
      if (unitChildren[u].length > 0) continue;
      let target = rank[u];
      for (const m of unitMembers[u]) {
        for (const f of parentFamiliesOf[m]) {
          for (const c of families[f].children) target = Math.max(target, rank[unitOf[c]]);
        }
      }
      if (target > rank[u]) {
        rank[u] = target;
        moved = true;
      }
    }
    if (!moved) break;
    pullDown();
  }

  // ---- Components ---------------------------------------------------------
  const kin = makeUnionFind(U);
  for (let u = 0; u < U; u += 1) for (const c of unitChildren[u]) kin.union(u, c);
  const componentUnits = new Map<number, number[]>();
  for (let u = 0; u < U; u += 1) {
    const root = kin.find(u);
    const list = componentUnits.get(root) ?? [];
    list.push(u);
    componentUnits.set(root, list);
  }
  const loners: number[] = [];
  const components: number[][] = [];
  for (const units of componentUnits.values()) {
    if (units.length === 1 && unitMembers[units[0]].length === 1) loners.push(units[0]);
    else components.push(units);
  }
  components.sort((a, b) => b.length - a.length || a[0] - b[0]);

  const unitLeft = new Float64Array(U);
  const centerOf = (m: number) => unitLeft[unitOf[m]] + offsetInUnit[m] + width / 2;
  const connectorOf = (f: number) => {
    const ps = families[f].parents;
    let s = 0;
    for (const p of ps) s += centerOf(p);
    return s / ps.length;
  };

  const finalRank = new Int32Array(U);
  const unitTop = new Float64Array(U);
  const clusterGap = familyGap;
  const rowPitch = height + ranksep;
  interface Cluster {
    units: number[];
    item: PackItem;
  }
  const clusters: Cluster[] = [];

  for (const units of components) {
    let minRank = Infinity;
    for (const u of units) minRank = Math.min(minRank, rank[u]);
    let maxRank = 0;
    for (const u of units) {
      finalRank[u] = rank[u] - minRank;
      maxRank = Math.max(maxRank, finalRank[u]);
    }

    // Initial order: depth-first from the top, children eldest first, so a
    // plain descendant tree starts out already untangled.
    const layers: number[][] = Array.from({ length: maxRank + 1 }, () => []);
    {
      const placed = new Set<number>();
      const visit = (u: number) => {
        const stack = [u];
        while (stack.length) {
          const v = stack.pop()!;
          if (placed.has(v)) continue;
          placed.add(v);
          layers[finalRank[v]].push(v);
          const next: number[] = [];
          for (const m of unitMembers[v]) {
            for (const f of familiesAsParent[m]) {
              for (const c of families[f].children) {
                const cu = unitOf[c];
                if (!placed.has(cu) && !next.includes(cu)) next.push(cu);
              }
            }
          }
          for (let k = next.length - 1; k >= 0; k -= 1) stack.push(next[k]);
        }
      };
      const roots = units.filter((u) => unitParents[u].length === 0);
      for (const u of roots) visit(u);
      for (const u of units) visit(u);
    }

    // Normalised position of each person within their rank, 0..1.
    const pos = new Float64Array(n);
    const refreshPositions = () => {
      for (const layer of layers) {
        let count = 0;
        for (const u of layer) count += unitMembers[u].length;
        let k = 0;
        for (const u of layer) {
          for (const m of unitMembers[u]) {
            pos[m] = (k + 0.5) / count;
            k += 1;
          }
        }
      }
    };
    const familyPos = (f: number) => {
      const ps = families[f].parents;
      let s = 0;
      for (const p of ps) s += pos[p];
      return s / ps.length;
    };
    const unitPos = (u: number) => {
      let s = 0;
      for (const m of unitMembers[u]) s += pos[m];
      return s / unitMembers[u].length;
    };
    const birthIndex = (u: number) => {
      for (const m of unitMembers[u]) {
        const f = parentFamiliesOf[m][0];
        if (f !== undefined) return families[f].children.indexOf(m);
      }
      return 0;
    };
    const totalCrossings = () => {
      let total = 0;
      for (let r = 0; r < maxRank; r += 1) {
        const pairs: Array<[number, number]> = [];
        for (const u of layers[r]) {
          for (const m of unitMembers[u]) {
            for (const f of familiesAsParent[m]) {
              if (families[f].parents[0] !== m) continue; // once per family
              const a = familyPos(f);
              for (const c of families[f].children) {
                if (finalRank[unitOf[c]] === r + 1) pairs.push([a, pos[c]]);
              }
            }
          }
        }
        total += countCrossings(pairs);
      }
      return total;
    };
    const sortLayer = (r: number, key: (u: number) => number) => {
      const keyed = layers[r].map((u, i) => ({ u, k: key(u), b: birthIndex(u), i }));
      keyed.sort((x, y) => x.k - y.k || x.b - y.b || x.i - y.i);
      layers[r] = keyed.map((x) => x.u);
    };
    const keyFromParents = (u: number) => {
      let s = 0;
      let c = 0;
      for (const m of unitMembers[u]) {
        for (const f of parentFamiliesOf[m]) {
          if (finalRank[unitOf[families[f].parents[0]]] < finalRank[u]) {
            s += familyPos(f);
            c += 1;
          }
        }
      }
      return c ? s / c : unitPos(u);
    };
    const keyFromChildren = (u: number) => {
      let s = 0;
      let c = 0;
      for (const m of unitMembers[u]) {
        for (const f of familiesAsParent[m]) {
          for (const ch of families[f].children) {
            if (finalRank[unitOf[ch]] > finalRank[u]) {
              s += pos[ch];
              c += 1;
            }
          }
        }
      }
      return c ? s / c : unitPos(u);
    };

    refreshPositions();
    let best = totalCrossings();
    let bestLayers = layers.map((l) => l.slice());
    let stale = 0;
    for (let sweep = 0; sweep < MAX_ORDER_SWEEPS && best > 0; sweep += 1) {
      if (sweep % 2 === 0) {
        for (let r = 1; r <= maxRank; r += 1) {
          sortLayer(r, keyFromParents);
          refreshPositions();
        }
      } else {
        for (let r = maxRank - 1; r >= 0; r -= 1) {
          sortLayer(r, keyFromChildren);
          refreshPositions();
        }
      }
      const crossings = totalCrossings();
      if (crossings < best) {
        best = crossings;
        bestLayers = layers.map((l) => l.slice());
        stale = 0;
      } else if (++stale >= 4) {
        break;
      }
    }
    for (let r = 0; r <= maxRank; r += 1) layers[r] = bestLayers[r];
    refreshPositions();

    // A couple whose partners both have parents in the tree: if the usual
    // mother-left order puts each partner on the far side from their own
    // family, the two sibling lines cross and overlap on the same row, and
    // the reader can't tell whose children they are. Turn the couple round
    // so each partner stands on their family's side.
    const upperFamilyPos = (m: number, r: number): number | null => {
      let s = 0;
      let c = 0;
      for (const f of parentFamiliesOf[m]) {
        if (finalRank[unitOf[families[f].parents[0]]] >= r) continue;
        s += familyPos(f);
        c += 1;
      }
      return c ? s / c : null;
    };
    let turned = false;
    for (let r = 1; r <= maxRank; r += 1) {
      for (const u of layers[r]) {
        const members = unitMembers[u];
        if (members.length !== 2) continue;
        const [left, right] = members;
        const leftFamily = upperFamilyPos(left, r);
        const rightFamily = upperFamilyPos(right, r);
        if (leftFamily === null || rightFamily === null || leftFamily <= rightFamily) continue;
        unitMembers[u] = [right, left];
        offsetInUnit[right] = 0;
        offsetInUnit[left] = width + partnerGap;
        turned = true;
      }
    }
    refreshPositions();
    // The children were ordered for the couple's old order: a partner's
    // children from another relationship now sit on the wrong side. Sort
    // the rows below once more and keep it unless it adds crossings.
    if (turned) {
      const before = totalCrossings();
      const saved = layers.map((l) => l.slice());
      for (let r = 1; r <= maxRank; r += 1) {
        sortLayer(r, keyFromParents);
        refreshPositions();
      }
      if (totalCrossings() > before) {
        for (let r = 0; r <= maxRank; r += 1) layers[r] = saved[r];
        refreshPositions();
      }
    }

    // A spouse who married into a sibling group stands on the outside of it,
    // not between two siblings: there the parents' line runs over the
    // spouse's card and reads as if they were a child too. Inside each run
    // of siblings, a sibling whose spouse stands on their right goes last
    // and one whose spouse stands on their left goes first.
    {
      const siblingFamily = (u: number): { f: number; side: number } | null => {
        const r = finalRank[u];
        const members = unitMembers[u];
        let found: { f: number; index: number } | null = null;
        for (let k = 0; k < members.length; k += 1) {
          const f = parentFamiliesOf[members[k]].find(
            (pf) => finalRank[unitOf[families[pf].parents[0]]] < r,
          );
          if (f === undefined) continue;
          if (found) return null; // both partners have parents here
          found = { f, index: k };
        }
        if (!found) return null;
        const side = members.length === 1 ? 0 : found.index === 0 ? 1 : found.index === members.length - 1 ? -1 : 0;
        return { f: found.f, side };
      };
      const before = totalCrossings();
      const saved = layers.map((l) => l.slice());
      let changed = false;
      for (let r = 1; r <= maxRank; r += 1) {
        const layer = layers[r];
        let start = 0;
        while (start < layer.length) {
          const head = siblingFamily(layer[start]);
          let end = start + 1;
          while (end < layer.length && head && siblingFamily(layer[end])?.f === head.f) end += 1;
          if (head && end - start > 1) {
            const run = layer.slice(start, end).map((u, i) => ({ u, side: siblingFamily(u)!.side, i }));
            run.sort((a, b) => a.side - b.side || a.i - b.i);
            run.forEach((x, i) => {
              if (layer[start + i] !== x.u) changed = true;
              layer[start + i] = x.u;
            });
          }
          start = end;
        }
      }
      if (changed) {
        refreshPositions();
        if (totalCrossings() > before) {
          for (let r = 0; r <= maxRank; r += 1) layers[r] = saved[r];
          refreshPositions();
        }
      }
    }

    // Coordinates. Gap between neighbours: nodesep for siblings, wider
    // between different families so each family reads as a group.
    const sharesParents = (a: number, b: number) => {
      const fa = new Set<number>();
      for (const m of unitMembers[a]) for (const f of parentFamiliesOf[m]) fa.add(f);
      for (const m of unitMembers[b]) for (const f of parentFamiliesOf[m]) if (fa.has(f)) return true;
      return false;
    };
    const gaps = layers.map((layer) =>
      layer.slice(1).map((u, i) => (sharesParents(layer[i], u) ? nodesep : familyGap)),
    );
    for (let r = 0; r <= maxRank; r += 1) {
      let x = 0;
      layers[r].forEach((u, i) => {
        unitLeft[u] = x;
        x += unitWidth[u] + (gaps[r][i] ?? 0);
      });
    }

    const desiredLeft = (u: number): { value: number; weight: number } => {
      let s = 0;
      let c = 0;
      const r = finalRank[u];
      for (const m of unitMembers[u]) {
        for (const f of parentFamiliesOf[m]) {
          if (finalRank[unitOf[families[f].parents[0]]] >= r) continue;
          // A family's children share one unit of pull toward their
          // parents, so a big sibling group doesn't drag the parents' line
          // around, while an only child (as in a pedigree) still centres
          // under them.
          const w = 1 / families[f].children.length;
          s += (connectorOf(f) - offsetInUnit[m] - width / 2) * w;
          c += w;
        }
      }
      const done = new Set<number>();
      for (const m of unitMembers[u]) {
        for (const f of familiesAsParent[m]) {
          if (done.has(f)) continue;
          done.add(f);
          let cs = 0;
          let cc = 0;
          for (const ch of families[f].children) {
            if (finalRank[unitOf[ch]] <= r) continue;
            cs += centerOf(ch);
            cc += 1;
          }
          if (!cc) continue;
          let connectorOffset = 0;
          for (const p of families[f].parents) connectorOffset += offsetInUnit[p] + width / 2;
          connectorOffset /= families[f].parents.length;
          // Parents centre over their children with the weight of the
          // whole sibling group.
          s += (cs / cc - connectorOffset) * cc;
          c += cc;
        }
      }
      return c ? { value: s / c, weight: c } : { value: unitLeft[u], weight: 0.25 };
    };

    const relaxLayer = (r: number): number => {
      const layer = layers[r];
      if (!layer.length) return 0;
      const base: number[] = [];
      let acc = 0;
      layer.forEach((u, i) => {
        base.push(acc);
        acc += unitWidth[u] + (gaps[r][i] ?? 0);
      });
      const values: number[] = [];
      const weights: number[] = [];
      layer.forEach((u, i) => {
        const d = desiredLeft(u);
        values.push(d.value - base[i]);
        weights.push(d.weight);
      });
      const fit = isotonicFit(values, weights);
      let moved = 0;
      layer.forEach((u, i) => {
        const next = fit[i] + base[i];
        moved = Math.max(moved, Math.abs(next - unitLeft[u]));
        unitLeft[u] = next;
      });
      return moved;
    };

    for (let it = 0; it < MAX_COORD_ITERATIONS; it += 1) {
      let moved = 0;
      if (it % 2 === 0) for (let r = 0; r <= maxRank; r += 1) moved = Math.max(moved, relaxLayer(r));
      else for (let r = maxRank; r >= 0; r -= 1) moved = Math.max(moved, relaxLayer(r));
      if (moved < 0.5 && it > 1) break;
    }

    // Place the component to the right of the previous one.
    let minX = Infinity;
    let maxX = -Infinity;
    for (const u of units) {
      minX = Math.min(minX, unitLeft[u]);
      maxX = Math.max(maxX, unitLeft[u] + unitWidth[u]);
    }
    for (const u of units) unitLeft[u] -= minX;
    clusters.push({
      units,
      item: { w: maxX - minX, h: maxRank * rowPitch + height },
    });
  }

  // People with no relatives in the tree: one block, filled row by row, so
  // they don't stretch the top rank across the canvas.
  if (loners.length) {
    const columns = Math.max(1, Math.ceil(Math.sqrt(loners.length)));
    const rows = Math.ceil(loners.length / columns);
    loners.forEach((u, i) => {
      unitLeft[u] = (i % columns) * (width + nodesep);
      finalRank[u] = Math.floor(i / columns);
    });
    clusters.push({
      units: loners,
      item: {
        w: Math.min(columns, loners.length) * width + (Math.min(columns, loners.length) - 1) * nodesep,
        h: (rows - 1) * rowPitch + height,
      },
    });
  }

  const packed = packClusters(
    clusters.map((c) => c.item),
    { gap: clusterGap, aspectRatio: dims.aspectRatio },
  );
  clusters.forEach((c, k) => {
    for (const u of c.units) {
      unitLeft[u] += packed[k].x;
      unitTop[u] = packed[k].y;
    }
  });

  let minLeft = Infinity;
  for (let u = 0; u < U; u += 1) minLeft = Math.min(minLeft, unitLeft[u]);
  const dx = marginx - minLeft;
  return nodes.map((node, i) => {
    const u = unitOf[i];
    return {
      ...node,
      position: {
        // Whole pixels: shifting clusters around must not add float drift.
        x: Math.round(unitLeft[u] + offsetInUnit[i] + dx),
        y: marginy + unitTop[u] + finalRank[u] * rowPitch,
      },
    };
  });
}
