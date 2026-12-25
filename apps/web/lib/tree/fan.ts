import type { PersonListItem, TreeData } from '@ancstra/shared';

/**
 * Ancestor slots for a circular fan chart ("ancestral circle"). Pure: the
 * component only draws what this returns.
 *
 * Generation g (1 = parents) has 2^g slots. Slot `index` is the path from
 * the root read as bits, most significant first: 0 = father's side,
 * 1 = mother's side. So in generation 2, index 0 is the father's father,
 * 1 the father's mother, 2 the mother's father, 3 the mother's mother.
 * Empty slots are kept (personId null) so the chart shows where the tree
 * stops, and record whose parent is missing (`childId`) so tapping one can
 * offer to add that parent.
 */

export interface FanSlot {
  generation: number;
  index: number;
  personId: string | null;
  /** The person in the previous generation this slot is a parent of. */
  childId: string;
  role: 'father' | 'mother';
}

export interface ParentsOf {
  father: string | null;
  mother: string | null;
}

/**
 * Father and mother per person, merged over every family they are a child
 * of: real data has a one-parent family next to the couple's, or a family
 * whose partner was deleted. Partners not in `persons` are ignored.
 */
export function parentIndex(data: TreeData): Map<string, ParentsOf> {
  const families = new Map(data.families.map((f) => [f.id, f]));
  const sexOf = new Map(data.persons.map((p) => [p.id, p.sex]));
  const out = new Map<string, ParentsOf>();
  for (const link of data.childLinks) {
    const f = families.get(link.familyId);
    if (!f) continue;
    const cur = out.get(link.personId) ?? { father: null, mother: null };
    const partners = [f.partner1Id, f.partner2Id].filter(
      (x): x is string => !!x && sexOf.has(x) && x !== cur.father && x !== cur.mother,
    );
    // Place by recorded sex first; anyone left fills an open side.
    const rest: string[] = [];
    for (const id of partners) {
      const sex = sexOf.get(id);
      if (sex === 'M' && !cur.father) cur.father = id;
      else if (sex === 'F' && !cur.mother) cur.mother = id;
      else rest.push(id);
    }
    for (const id of rest) {
      if (!cur.father && sexOf.get(id) !== 'F') cur.father = id;
      else if (!cur.mother && sexOf.get(id) !== 'M') cur.mother = id;
    }
    out.set(link.personId, cur);
  }
  return out;
}

export function buildFan(data: TreeData, rootId: string, generations: number): FanSlot[] {
  const parents = parentIndex(data);
  const slots: FanSlot[] = [];
  // The previous generation's people, by slot index; null where unknown.
  let prev: (string | null)[] = [rootId];
  for (let g = 1; g <= generations; g++) {
    const next: (string | null)[] = [];
    prev.forEach((childId, i) => {
      const p = childId ? parents.get(childId) : undefined;
      for (const role of ['father', 'mother'] as const) {
        const personId = p?.[role] ?? null;
        next.push(personId);
        // Below an unknown person there is nothing to add yet: skip those
        // slots entirely rather than drawing empty ones nobody can fill.
        if (childId) slots.push({ generation: g, index: i * 2 + (role === 'father' ? 0 : 1), personId, childId, role });
      }
    });
    prev = next;
  }
  return slots;
}

/**
 * A sensible person to centre the fan on when nothing else is chosen: the
 * one with the most known ancestors, youngest first on ties — usually the
 * user or their children.
 */
export function defaultFanRoot(data: TreeData): PersonListItem | null {
  if (data.persons.length === 0) return null;
  const parents = parentIndex(data);
  const memo = new Map<string, number>();
  const count = (id: string, seen: Set<string>): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const p = parents.get(id);
    let n = 0;
    for (const pid of [p?.father, p?.mother]) if (pid) n += 1 + count(pid, seen);
    seen.delete(id);
    memo.set(id, n);
    return n;
  };
  const year = (p: PersonListItem) => Number(p.birthDate?.match(/\d{4}/)?.[0] ?? 0);
  return [...data.persons].sort(
    (a, b) => count(b.id, new Set()) - count(a.id, new Set()) || year(b) - year(a),
  )[0];
}

/** Wedge geometry: angles in degrees clockwise from 12 o'clock. Father's side on the left. */
export function slotAngles(generation: number, index: number): { start: number; end: number } {
  const span = 360 / 2 ** generation;
  const start = -180 + index * span;
  return { start, end: start + span };
}

export type RelativeKind = 'father' | 'mother' | 'parent' | 'partner' | 'son' | 'daughter' | 'child';

/**
 * Parents, partners and children of one person, in that order, each with
 * the word to show for them. Used for the one-tap hops in the phone sheet.
 * Children are oldest first.
 */
export function immediateRelatives(data: TreeData, id: string): { person: PersonListItem; kind: RelativeKind }[] {
  const byId = new Map(data.persons.map((p) => [p.id, p]));
  const out: { person: PersonListItem; kind: RelativeKind }[] = [];
  const seen = new Set<string>([id]);
  const push = (pid: string | null | undefined, kind: RelativeKind) => {
    const p = pid ? byId.get(pid) : undefined;
    if (!p || seen.has(p.id)) return;
    seen.add(p.id);
    out.push({ person: p, kind });
  };
  const childFams = new Set(data.childLinks.filter((l) => l.personId === id).map((l) => l.familyId));
  const parents = data.families
    .filter((f) => childFams.has(f.id))
    .flatMap((f) => [f.partner1Id, f.partner2Id])
    .map((pid) => (pid ? byId.get(pid) : undefined))
    .filter((p): p is PersonListItem => !!p);
  const rank = (p: PersonListItem) => (p.sex === 'M' ? 0 : p.sex === 'F' ? 1 : 2);
  for (const p of [...parents].sort((a, b) => rank(a) - rank(b))) {
    push(p.id, p.sex === 'M' ? 'father' : p.sex === 'F' ? 'mother' : 'parent');
  }
  const ownFams = data.families.filter((f) => f.partner1Id === id || f.partner2Id === id);
  for (const f of ownFams) push(f.partner1Id === id ? f.partner2Id : f.partner1Id, 'partner');
  const year = (p: PersonListItem) => Number(p.birthDate?.match(/\d{4}/)?.[0] ?? 9999);
  const ownIds = new Set(ownFams.map((f) => f.id));
  const kids = data.childLinks
    .filter((l) => ownIds.has(l.familyId))
    .map((l) => byId.get(l.personId))
    .filter((p): p is PersonListItem => !!p)
    .sort((a, b) => year(a) - year(b));
  for (const k of kids) push(k.id, k.sex === 'M' ? 'son' : k.sex === 'F' ? 'daughter' : 'child');
  return out;
}
