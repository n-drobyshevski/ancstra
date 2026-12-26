import { describe, it, expect } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { ChildLink, FamilyRecord, PersonListItem, TreeData } from '@ancstra/shared';
import { applyDagreLayout, treeDataToFlow } from '../../components/tree/tree-utils';
import { isotonicFit } from '../../components/tree/family-layout';

const W = 120; // compact card width
const PAIR_DX = 136; // compact width + partner gap

const person = (id: string, sex: 'M' | 'F' | 'U', birthDate: string | null = null): PersonListItem => ({
  id, givenName: id, surname: id, sex, isLiving: false, birthDate,
});
const family = (id: string, p1: string | null, p2: string | null): FamilyRecord => ({
  id, partner1Id: p1, partner2Id: p2, relationshipType: 'married', validationStatus: 'confirmed',
});
const link = (familyId: string, personId: string): ChildLink => ({
  familyId, personId, validationStatus: 'confirmed',
});

function layout(data: TreeData): { nodes: Node[]; edges: Edge[]; at: (id: string) => { x: number; y: number } } {
  const { nodes, edges } = treeDataToFlow(data, { genealogicalOrdering: true });
  const laid = applyDagreLayout(nodes, edges, undefined, 'compact', { genealogicalOrdering: true });
  const byId = new Map(laid.map((n) => [n.id, n.position]));
  return { nodes: laid, edges, at: (id) => byId.get(id)! };
}

function overlaps(nodes: Node[]): number {
  const rows = new Map<number, number[]>();
  for (const n of nodes) {
    const y = Math.round(n.position.y);
    const row = rows.get(y) ?? [];
    row.push(n.position.x);
    rows.set(y, row);
  }
  let count = 0;
  for (const xs of rows.values()) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i += 1) if (xs[i] - xs[i - 1] < W - 0.5) count += 1;
  }
  return count;
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/** Deterministic descendant tree: every child marries someone with no
 * parents in the tree, as in most real trees built from one line. */
function descendants(lines: number, generations: number): TreeData {
  const persons: PersonListItem[] = [];
  const families: FamilyRecord[] = [];
  const childLinks: ChildLink[] = [];
  let seed = 7;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  let id = 0;
  for (let l = 0; l < lines; l += 1) {
    let couples: Array<[string, string]> = [];
    const a = `p${id++}`;
    const b = `p${id++}`;
    persons.push(person(a, 'M', '1800'), person(b, 'F', '1802'));
    couples.push([a, b]);
    for (let g = 1; g < generations; g += 1) {
      const next: Array<[string, string]> = [];
      for (const [m, f] of couples) {
        const fid = `f${id++}`;
        families.push(family(fid, m, f));
        const kids = 1 + Math.floor(rand() * 3);
        for (let k = 0; k < kids; k += 1) {
          const child = `p${id++}`;
          const sex = rand() < 0.5 ? 'M' : 'F';
          persons.push(person(child, sex, String(1800 + g * 30 + k)));
          childLinks.push(link(fid, child));
          if (g < generations - 1 || rand() < 0.5) {
            const spouse = `p${id++}`;
            persons.push(person(spouse, sex === 'M' ? 'F' : 'M', String(1801 + g * 30)));
            const pair: [string, string] = sex === 'M' ? [child, spouse] : [spouse, child];
            if (g < generations - 1) next.push(pair);
            else families.push(family(`f${id++}`, pair[0], pair[1]));
          }
        }
      }
      couples = next;
    }
  }
  return { persons, families, childLinks };
}

function pedigree(generations: number): TreeData {
  const persons = [person('h', 'U', '2000')];
  const families: FamilyRecord[] = [];
  const childLinks: ChildLink[] = [];
  let frontier = ['h'];
  for (let g = 1; g < generations; g += 1) {
    const next: string[] = [];
    for (const c of frontier) {
      persons.push(person(`${c}f`, 'M', String(2000 - 30 * g)), person(`${c}m`, 'F', String(2002 - 30 * g)));
      families.push(family(`F${c}`, `${c}f`, `${c}m`));
      childLinks.push(link(`F${c}`, c));
      next.push(`${c}f`, `${c}m`);
    }
    frontier = next;
  }
  return { persons, families, childLinks };
}

function childOffsets(data: TreeData, at: (id: string) => { x: number; y: number }): number[] {
  const familyById = new Map(data.families.map((f) => [f.id, f]));
  return data.childLinks.map((l) => {
    const f = familyById.get(l.familyId)!;
    const parents = [f.partner1Id, f.partner2Id].filter((p): p is string => !!p);
    const mid = parents.reduce((s, p) => s + at(p).x, 0) / parents.length;
    return Math.abs(at(l.personId).x - mid);
  });
}

describe('family layout on large trees', () => {
  const data = descendants(4, 6);

  it('builds a tree of a few hundred people', () => {
    expect(data.persons.length).toBeGreaterThan(300);
  });

  it('never overlaps cards in a row', () => {
    expect(overlaps(layout(data).nodes)).toBe(0);
  });

  it('keeps every couple side by side on one row', () => {
    const { at } = layout(data);
    for (const f of data.families) {
      if (!f.partner1Id || !f.partner2Id) continue;
      const a = at(f.partner1Id);
      const b = at(f.partner2Id);
      expect(a.y).toBe(b.y);
      expect(Math.abs(a.x - b.x)).toBe(PAIR_DX);
    }
  });

  it('puts every child one row below their parents', () => {
    const { at } = layout(data);
    const rowStep = at(data.childLinks[0].personId).y - at(data.families[0].partner1Id!).y;
    expect(rowStep).toBeGreaterThan(0);
    const familyById = new Map(data.families.map((f) => [f.id, f]));
    for (const l of data.childLinks) {
      const parent = familyById.get(l.familyId)!.partner1Id!;
      expect(at(l.personId).y - at(parent).y).toBe(rowStep);
    }
  });

  it('keeps children close to their parents', () => {
    const { at } = layout(data);
    // A sibling group of couples is several cards wide, so children can't
    // all sit under the midpoint; what matters is that nobody drifts off.
    expect(median(childOffsets(data, at))).toBeLessThan(3 * W);
  });

  it('centres an only child under their parents in a pedigree', () => {
    const ped = pedigree(7);
    const { nodes, at } = layout(ped);
    expect(overlaps(nodes)).toBe(0);
    expect(median(childOffsets(ped, at))).toBeLessThan(2 * W);
    for (const f of ped.families) {
      expect(Math.abs(at(f.partner1Id!).x - at(f.partner2Id!).x)).toBe(PAIR_DX);
    }
  });

  it('is fast enough for thousands of people', () => {
    const big = descendants(12, 7);
    expect(big.persons.length).toBeGreaterThan(2000);
    const t = performance.now();
    layout(big);
    // Dagre took several seconds here; the family layout takes well under one.
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('family layout details', () => {
  it('seats a childless spouse who married in next to their partner', () => {
    const tree: TreeData = {
      persons: [
        person('gf', 'M', '1900'), person('gm', 'F', '1902'),
        person('son', 'M', '1930'), person('daughter', 'F', '1932'),
        person('wife', 'F', '1931'), person('husband', 'M', '1929'),
        person('grandkid', 'U', '1960'),
      ],
      families: [
        family('f1', 'gf', 'gm'),
        family('f2', 'son', 'wife'), // childless
        family('f3', 'husband', 'daughter'),
      ],
      childLinks: [link('f1', 'son'), link('f1', 'daughter'), link('f3', 'grandkid')],
    };
    const { nodes, at } = layout(tree);
    expect(overlaps(nodes)).toBe(0);
    expect(at('wife').y).toBe(at('son').y);
    expect(at('wife').x - at('son').x).toBe(-PAIR_DX); // mother-left
    expect(at('husband').y).toBe(at('daughter').y);
    expect(at('wife').y).toBeGreaterThan(at('gf').y);
  });

  it('turns a couple round when both families are in the tree, so their sibling lines do not cross', () => {
    const tree: TreeData = {
      persons: [
        person('hf', 'M', '1900'), person('hm', 'F', '1902'),
        person('wf', 'M', '1905'), person('wm', 'F', '1906'),
        person('husband', 'M', '1930'), person('hs1', 'F', '1932'), person('hs2', 'M', '1935'),
        person('wife', 'F', '1933'), person('ws1', 'M', '1936'),
        person('kid', 'U', '1960'),
      ],
      families: [
        family('fh', 'hf', 'hm'),
        family('fw', 'wf', 'wm'),
        family('couple', 'husband', 'wife'),
      ],
      childLinks: [
        link('fh', 'husband'), link('fh', 'hs1'), link('fh', 'hs2'),
        link('fw', 'wife'), link('fw', 'ws1'),
        link('couple', 'kid'),
      ],
    };
    const { nodes, at } = layout(tree);
    expect(overlaps(nodes)).toBe(0);
    expect(Math.abs(at('wife').x - at('husband').x)).toBe(PAIR_DX);
    // Each family's children occupy their own stretch of the row.
    const span = (ids: string[]) => {
      const xs = ids.map((id) => at(id).x);
      return [Math.min(...xs), Math.max(...xs)];
    };
    const [hLo, hHi] = span(['husband', 'hs1', 'hs2']);
    const [wLo, wHi] = span(['wife', 'ws1']);
    expect(hHi < wLo || wHi < hLo).toBe(true);
  });

  it('puts people with no relatives beside the tree, not across its top row', () => {
    const tree: TreeData = {
      persons: [
        person('dad', 'M', '1930'), person('mum', 'F', '1932'), person('kid', 'U', '1960'),
        ...Array.from({ length: 9 }, (_, i) => person(`loner${i}`, 'U')),
      ],
      families: [family('f', 'dad', 'mum')],
      childLinks: [link('f', 'kid')],
    };
    const { at } = layout(tree);
    const treeRight = Math.max(at('dad').x, at('mum').x, at('kid').x) + W;
    for (let i = 0; i < 9; i += 1) expect(at(`loner${i}`).x).toBeGreaterThan(treeRight);
    // A block of several rows, closer together than generations are.
    const lonerRows = [...new Set(Array.from({ length: 9 }, (_, i) => at(`loner${i}`).y))].sort((a, b) => a - b);
    expect(lonerRows.length).toBeGreaterThan(1);
    expect(lonerRows.length).toBeLessThan(9);
    expect(lonerRows[1] - lonerRows[0]).toBeLessThan(at('kid').y - at('dad').y);
  });

  it('puts namesakes with no relatives next to each other', () => {
    const named = (id: string, surname: string) => ({ ...person(id, 'U'), surname });
    const tree: TreeData = {
      persons: [named('b1', 'Beta'), named('x', ''), named('a1', 'Alpha'), named('b2', 'beta'), named('a2', 'Alpha')],
      families: [],
      childLinks: [],
    };
    const { nodes } = layout(tree);
    const reading = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    expect(reading.map((n) => n.id)).toEqual(['a1', 'a2', 'b1', 'b2', 'x']);
  });

  it('survives a cycle in bad data', () => {
    const tree: TreeData = {
      persons: [person('a', 'M'), person('b', 'F'), person('c', 'M')],
      families: [family('f1', 'a', null), family('f2', 'b', null), family('f3', 'c', null)],
      childLinks: [link('f1', 'b'), link('f2', 'c'), link('f3', 'a')],
    };
    const { nodes } = layout(tree);
    expect(nodes).toHaveLength(3);
    for (const n of nodes) expect(Number.isFinite(n.position.x) && Number.isFinite(n.position.y)).toBe(true);
  });
});

describe('isotonicFit', () => {
  it('returns sorted input unchanged', () => {
    expect(isotonicFit([1, 2, 3], [1, 1, 1])).toEqual([1, 2, 3]);
  });

  it('pools violators to their weighted mean', () => {
    expect(isotonicFit([3, 1], [1, 3])).toEqual([1.5, 1.5]);
    expect(isotonicFit([1, 5, 2, 2], [1, 1, 1, 1])).toEqual([1, 3, 3, 3]);
  });
});

describe('family layout: siblings and half-siblings', () => {
  // Two grandfathers; one has a childless daughter and a daughter whose
  // child marries into the other line. A father has children with his wife
  // and three more with no mother recorded.
  const data = (): TreeData => ({
    persons: [
      person('petrD', 'M'), person('petrK', 'M'), person('afan', 'M'), person('lid', 'F'),
      person('alek', 'M'), person('nad', 'F'), person('alex', 'M'), person('ira', 'F'),
      person('vlad', 'M'), person('mar', 'F'),
      person('a1', 'F'), person('a2', 'M'), person('a3', 'F'),
      person('s1', 'F'), person('s2', 'F'), person('s3', 'M'),
    ],
    families: [
      family('f1', 'petrD', null), family('f2', 'petrK', null), family('f3', 'afan', null),
      family('f5', 'alex', 'ira'), family('f7', 'vlad', 'mar'), family('f7b', 'vlad', null),
      family('f8', 'alek', null),
    ],
    childLinks: [
      link('f1', 'afan'), link('f2', 'ira'), link('f2', 'lid'), link('f3', 'alek'), link('f3', 'nad'),
      link('f5', 'mar'), link('f8', 'vlad'),
      link('f7', 'a1'), link('f7', 'a2'), link('f7', 'a3'),
      link('f7b', 's1'), link('f7b', 's2'), link('f7b', 's3'),
    ],
  });

  it('puts a childless sister on the row of her sister, with their father right above', () => {
    const { at } = layout(data());
    expect(at('lid').y).toBe(at('ira').y);
    expect(at('petrK').y).toBe(at('afan').y);
    expect(at('petrK').y).toBeLessThan(at('lid').y);
  });

  it('puts a married-in spouse on the outside of the sibling group', () => {
    const { at } = layout(data());
    const [lo, hi] = [at('lid').x, at('ira').x].sort((p, q) => p - q);
    expect(at('alex').x < lo || at('alex').x > hi).toBe(true);
    expect(Math.abs(at('alex').x - at('ira').x)).toBe(PAIR_DX);
  });

  it("keeps each sibling group together and a father's other children on his side", () => {
    const { at, nodes } = layout(data());
    const xs = (ids: string[]) => ids.map((id) => at(id).x);
    // Nadezhda and Aleksei stay side by side: nobody between them.
    const [lo, hi] = [at('nad').x, at('alek').x].sort((p, q) => p - q);
    const between = nodes.filter((n) => n.position.y === at('nad').y && n.position.x > lo && n.position.x < hi);
    expect(between).toHaveLength(0);
    const fatherLeft = at('vlad').x < at('mar').x;
    const solo = xs(['s1', 's2', 's3']);
    const shared = xs(['a1', 'a2', 'a3']);
    if (fatherLeft) expect(Math.max(...solo)).toBeLessThan(Math.min(...shared));
    else expect(Math.min(...solo)).toBeGreaterThan(Math.max(...shared));
    expect(overlaps(nodes)).toBe(0);
  });
});

/** Pairs of parent → child lines of different families that change sides
 * between two rows. */
function crossings(data: TreeData, at: (id: string) => { x: number; y: number }): number {
  const lines = data.childLinks.map((l) => {
    const f = data.families.find((x) => x.id === l.familyId)!;
    const parents = [f.partner1Id, f.partner2Id].filter((p): p is string => !!p).map(at);
    return {
      family: f.id,
      row: parents[0].y,
      from: parents.reduce((sum, p) => sum + p.x, 0) / parents.length,
      to: at(l.personId).x,
    };
  });
  let count = 0;
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      const [a, b] = [lines[i], lines[j]];
      if (a.family !== b.family && a.row === b.row && (a.from - b.from) * (a.to - b.to) < 0) count += 1;
    }
  }
  return count;
}

/** People k1, k2, … with the given sexes, in input order. */
function shapeOf(sexes: string, families: Array<[parents: string[], children: string[]]>): TreeData {
  return {
    persons: [...sexes].map((sex, i) => person(`k${i + 1}`, sex as 'M' | 'F' | 'U')),
    families: families.map(([ps], i) => family(`f${i}`, ps[0], ps[1] ?? null)),
    childLinks: families.flatMap(([, cs], i) => cs.map((c) => link(`f${i}`, c))),
  };
}

describe('families joined by marriages', () => {
  // The shape of a real tree: two couples whose four families are all known,
  // and whose children married each other. The input order matters: sweeping
  // from the top alone left one of seven siblings among another family.
  const tree: TreeData = shapeOf(
    'MMMFFMMMMFMFMMMMMFMMMUUFUFUFMUUUMUUUMUUUUUF',
    [
      [['k14'], ['k15']],
      [['k11'], ['k19', 'k18', 'k9']],
      [['k15', 'k12'], ['k27', 'k1']],
      [['k18', 'k8'], ['k38', 'k16', 'k17', 'k43']],
      [['k43', 'k29'], ['k7', 'k33']],
      [['k7'], ['k23', 'k30']],
      [['k5', 'k6'], ['k32', 'k24', 'k3', 'k4', 'k2', 'k36', 'k40']],
      [['k10', 'k20'], ['k31', 'k25', 'k29']],
      [['k1', 'k24'], ['k26', 'k22', 'k37']],
      [['k37', 'k28'], ['k39', 'k41']],
      [['k26', 'k33'], ['k34', 'k42']],
      [['k22'], ['k35']],
      [['k13'], ['k21', 'k20']],
    ],
  );
  const { nodes, at } = layout(tree);

  it('draws them without a crossing', () => {
    expect(overlaps(nodes)).toBe(0);
    expect(crossings(tree, at)).toBe(0);
  });

  it('keeps brothers and sisters together', () => {
    const marriedIn = (id: string) => !tree.childLinks.some((l) => l.personId === id);
    for (const f of tree.families) {
      const own = tree.childLinks.filter((l) => l.familyId === f.id).map((l) => l.personId);
      const xs = own.map((id) => at(id).x);
      const between = nodes.filter((n) =>
        n.position.y === at(own[0]).y && !own.includes(n.id) && !marriedIn(n.id) &&
        n.position.x > Math.min(...xs) && n.position.x < Math.max(...xs));
      expect(between.map((n) => n.id)).toEqual([]);
    }
  });

  it('gives the same drawing every time', () => {
    expect(layout(tree).nodes.map((n) => n.position)).toEqual(nodes.map((n) => n.position));
  });
});

describe('rows', () => {
  it('keeps every line one row long when one side is known further back', () => {
    // The mother has four generations above her; the father's side has two,
    // and an aunt with descendants.
    // k1: the child. k2, k3: mother and father.
    const tree = shapeOf('UFMUUUUUUUUUU', [
      [['k2', 'k3'], ['k1']],
      [['k4'], ['k2']], [['k5'], ['k4']], [['k6'], ['k5']], [['k7'], ['k6']],
      [['k8'], ['k3']],
      [['k9'], ['k8', 'k10']],
      [['k10'], ['k11']], [['k11'], ['k12']], [['k12'], ['k13']],
    ]);
    const { at } = layout(tree);
    const rowPitch = at('k1').y - at('k2').y;
    for (const l of tree.childLinks) {
      const f = tree.families.find((x) => x.id === l.familyId)!;
      expect(at(l.personId).y - at(f.partner1Id!).y).toBe(rowPitch);
    }
  });
});
