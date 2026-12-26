/**
 * Rows for the couples of the family layout: every child at least one row
 * below their parents, with parent → child lines spanning as few rows as
 * possible in total. A line that skips a row runs behind the cards in between.
 *
 * Counting rows from the top isn't enough. It puts a couple just below their
 * deepest line of ancestors, so when one side of a family is known two
 * generations further back than the other, that side's branches end up two
 * rows too high. Moving a single couple can't repair that, because the
 * whole branch has to move. This is the network simplex method of Gansner et
 * al., "A Technique for Drawing Directed Graphs" (1993), section 2: keep a
 * spanning tree of lines that span exactly one row, and while some tree line
 * has more lines crossing it upwards than downwards, let that part of the
 * drawing slide until another line becomes tight.
 *
 * `rank` must already be valid (each child below its parents) and is changed
 * in place. `units` is one connected component and `edges` its parent → child
 * pairs. Unique up to the units' order, so the layout stays deterministic.
 */
export function shortenLines(units: number[], edges: Array<[number, number]>, rank: Int32Array): void {
  const k = units.length;
  if (k < 3 || edges.length < k - 1) return;
  const local = new Map(units.map((u, i) => [u, i] as const));
  const from = Int32Array.from(edges, (e) => local.get(e[0])!);
  const to = Int32Array.from(edges, (e) => local.get(e[1])!);
  const y = Int32Array.from(units, (u) => rank[u]);
  const slack = (e: number) => y[to[e]] - y[from[e]] - 1;
  const incident: number[][] = Array.from({ length: k }, () => []);
  for (let e = 0; e < edges.length; e += 1) {
    incident[from[e]].push(e);
    incident[to[e]].push(e);
  }

  // A spanning tree of tight lines. Grow it from the first unit; when no tight
  // line leads out of it, slide it by the smallest slack around it.
  const inTree = new Uint8Array(edges.length);
  {
    const reached = new Uint8Array(k);
    const list = [0];
    reached[0] = 1;
    let head = 0;
    while (list.length < k) {
      for (; head < list.length; head += 1) {
        const a = list[head];
        for (const e of incident[a]) {
          const b = from[e] === a ? to[e] : from[e];
          if (reached[b] || slack(e) !== 0) continue;
          reached[b] = 1;
          inTree[e] = 1;
          list.push(b);
        }
      }
      if (list.length === k) break;
      let pick = -1;
      for (let e = 0; e < edges.length; e += 1) {
        if (reached[from[e]] !== reached[to[e]] && (pick === -1 || slack(e) < slack(pick))) pick = e;
      }
      if (pick === -1) return; // not connected: leave the rows as they are
      const shift = reached[from[pick]] ? slack(pick) : -slack(pick);
      for (const a of list) y[a] += shift;
      head = 0;
    }
  }

  // Lines leaving a unit minus lines entering it. Summed over one side of a
  // cut, lines within that side cancel out.
  const surplus = new Int32Array(k);
  for (let e = 0; e < edges.length; e += 1) {
    surplus[from[e]] += 1;
    surplus[to[e]] -= 1;
  }

  const parentEdge = new Int32Array(k);
  const below = new Int32Array(k);
  // Each round shortens the total or ends; the cap only guards against
  // cycling between equally short drawings.
  for (let round = 0; round < 4 * k; round += 1) {
    // Hang the tree from unit 0, then add up the surplus from the leaves.
    const walk = [0];
    parentEdge.fill(-1);
    for (let i = 0; i < walk.length; i += 1) {
      const a = walk[i];
      for (const e of incident[a]) {
        if (!inTree[e] || e === parentEdge[a]) continue;
        const b = from[e] === a ? to[e] : from[e];
        parentEdge[b] = e;
        walk.push(b);
      }
    }
    below.set(surplus);
    let leave = -1;
    let worst = 0;
    for (let i = walk.length - 1; i > 0; i -= 1) {
      const a = walk[i];
      const e = parentEdge[a];
      const up = from[e] === a ? to[e] : from[e];
      below[up] += below[a];
      // Cut value: lines from the upper end's side minus lines coming back.
      const cut = from[e] === a ? below[a] : -below[a];
      if (cut < worst || (cut === worst && leave !== -1 && e < leave)) {
        worst = cut;
        leave = e;
      }
    }
    if (leave === -1) break;

    // The side holding the upper end of the line that leaves the tree.
    const side = new Uint8Array(k);
    const list = [from[leave]];
    side[from[leave]] = 1;
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i];
      for (const e of incident[a]) {
        if (!inTree[e] || e === leave) continue;
        const b = from[e] === a ? to[e] : from[e];
        if (side[b]) continue;
        side[b] = 1;
        list.push(b);
      }
    }
    let enter = -1;
    for (let e = 0; e < edges.length; e += 1) {
      if (!side[from[e]] && side[to[e]] && (enter === -1 || slack(e) < slack(enter))) enter = e;
    }
    if (enter === -1) break;
    const shift = slack(enter);
    for (const a of list) y[a] -= shift;
    inTree[leave] = 0;
    inTree[enter] = 1;
  }
  units.forEach((u, i) => {
    rank[u] = y[i];
  });
}
