/**
 * Who may still be alive.
 *
 * Most people in a tree have no death on record, and many have no dates at
 * all. Treating every one of them as living hides ancestors from the 1700s;
 * treating them as deceased would expose real living relatives. So the dates
 * in the tree are turned into the earliest and the latest year each person can
 * have been born, and passed along to relatives: a child is at least 12 years
 * younger than a parent, a wife is rarely more than 60 years younger than her
 * husband, and so on.
 *
 *  - deceased: even the latest possible birth is further back than the
 *    family's limit (100 years unless the family changed it);
 *  - living:   born within that limit, going by their own dates or the usual
 *    ages of parents, children and couples;
 *  - unknown:  neither. These people stay as private as living ones, but
 *    nothing may claim that they are alive.
 *
 * What a person said about someone (`source: 'stated'`) always wins, except
 * that a dated death beats "is alive". See docs/architecture/decisions/026-living-status.md.
 */

/** Where the living status comes from; `none`: there is nothing to go on. */
export const LIVING_SOURCES = ['stated', 'dates', 'relatives', 'none'] as const;
export type LivingSource = (typeof LIVING_SOURCES)[number];

export const DEFAULT_LIVING_YEARS = 100;

export interface LivingStatus {
  /** False only when deceased: an unknown status is `true` with source `none`. */
  isLiving: boolean;
  source: LivingSource;
}

interface StoredStatus { isLiving: boolean; livingSource?: LivingSource | null }

/** For labels. Privacy goes by `isLiving` alone, which includes the unknown. */
export function livingStatus(p: StoredStatus): 'living' | 'deceased' | 'unknown' {
  if (!p.isLiving) return 'deceased';
  return p.livingSource === 'none' ? 'unknown' : 'living';
}
export const isKnownLiving = (p: StoredStatus): boolean => livingStatus(p) === 'living';

/**
 * What somebody said about the person; null when it is worked out. Without a
 * stored source, "deceased" was somebody's choice and "living" the default.
 */
export const statedLiving = (p: StoredStatus): boolean | null =>
  p.livingSource === 'stated' || (p.livingSource == null && !p.isLiving) ? p.isLiving : null;

/** The two columns of `persons` for what somebody said, or null to have it worked out. */
export const livingColumns = (stated: boolean | null | undefined): { isLiving: boolean; livingSource: LivingSource } =>
  stated == null ? { isLiving: true, livingSource: 'none' } : { isLiving: stated, livingSource: 'stated' };

export interface LivingTree {
  persons: ReadonlyArray<{ id: string; sex: string | null; stated: boolean | null }>;
  /** Only relationships the family accepts; a proposed one may be wrong. */
  families: ReadonlyArray<{ id: string; partner1Id: string | null; partner2Id: string | null }>;
  childLinks: ReadonlyArray<{
    familyId: string;
    personId: string;
    /** 'adopted', 'foster' and 'step' say little about ages; the rest counts as birth. */
    relationshipToParent1?: string | null;
    relationshipToParent2?: string | null;
  }>;
  /** `dateSort` and `dateEndSort` are YYYYMMDD, with zeros for unknown parts. */
  events: ReadonlyArray<{
    personId: string | null;
    familyId: string | null;
    eventType: string;
    dateSort: number | null;
    dateEndSort?: number | null;
    dateModifier?: string | null;
  }>;
}

const DEATH_EVENTS = new Set(['death', 'burial', 'cremation', 'probate']);
const NOT_BY_BIRTH = new Set(['adopted', 'foster', 'step']);
const COUPLE_EVENTS = new Set(['marriage', 'divorce', 'engagement', 'annulment']);

const MIN_PARENT_AGE = 12;
/** Nobody is on record as having lived longer than 122 years. */
const LONGEST_LIFE = 122;

/** The most years between two births, by how the people are related. */
interface Gaps {
  /** At least this many years from a parent to a child. */
  minParent: number;
  mother: number;
  father: number;
  spouse: number;
  /** Children of one family whose parents are not in the tree. */
  sibling: number;
}
/** No real family breaks these, but over a few generations they add up to centuries. */
const EXTREME: Gaps = { minParent: MIN_PARENT_AGE, mother: 55, father: 80, spouse: 60, sibling: 60 };
/**
 * Ordinary families; one `SLACK` for the whole chain covers the unusual one in
 * it. Chosen for generations of 27 years (mothers, give or take 6) and 31
 * (fathers, give or take 8), so that a chain of any length stays inside.
 */
const ORDINARY: Gaps = { minParent: 22, mother: 35, father: 40, spouse: 15, sibling: 15 };
const SLACK = 25;
const MAX_STEPS_PER_PERSON = 500;

interface Edge { to: string; relation: 'parent' | 'mother' | 'father' | 'spouse' | 'siblings' | 'sibling' }

/**
 * How many years after one person a relative can have been born at the latest.
 * Mirrored: how many years before them at the earliest.
 */
function gap(relation: Edge['relation'], gaps: Gaps, mirrored: boolean, toSex: string | null): number {
  switch (relation) {
    // From a child to its parent: born at least `minParent` years before it.
    case 'parent': return mirrored ? (toSex === 'F' ? gaps.mother : gaps.father) : -gaps.minParent;
    // From a parent to a child.
    case 'mother': return mirrored ? -gaps.minParent : gaps.mother;
    case 'father': return mirrored ? -gaps.minParent : gaps.father;
    case 'spouse': return gaps.spouse;
    // To the stand-in for unknown parents, and from there to each of their children.
    case 'siblings': return 0;
    case 'sibling': return gaps.sibling;
  }
}

/**
 * The lowest value each person can have, given `start` values and the gaps
 * along their relationships (Bellman-Ford). People in `fixed` keep theirs.
 *
 * Steps to a parent are negative, so wrong data (someone who is their own
 * grandparent) could lower values for ever. A chain therefore never visits the
 * same person twice, and the number of steps has a limit; stopping early only
 * leaves values too high, which means "may be living".
 */
function spread(
  start: ReadonlyMap<string, number>,
  fixed: ReadonlySet<string>,
  edges: ReadonlyMap<string, readonly Edge[]>,
  sexOf: ReadonlyMap<string, string | null>,
  gaps: Gaps,
  mirrored: boolean,
): Map<string, number> {
  const value = new Map(start);
  const from = new Map<string, string>();
  const cameThrough = (id: string, person: string): boolean => {
    for (let at: string | undefined = id; at !== undefined; at = from.get(at)) if (at === person) return true;
    return false;
  };
  // Lowest first: most people are then settled the first time they are reached.
  const queue = [...start].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const queued = new Set(queue);
  let steps = MAX_STEPS_PER_PERSON * (sexOf.size + 1);
  for (let i = 0; i < queue.length && steps > 0; i++) {
    const id = queue[i];
    queued.delete(id);
    for (const { to, relation } of edges.get(id) ?? []) {
      steps--;
      if (fixed.has(to)) continue;
      const next = value.get(id)! + gap(relation, gaps, mirrored, sexOf.get(to) ?? null);
      if (next >= (value.get(to) ?? Infinity) || cameThrough(id, to)) continue;
      value.set(to, next);
      from.set(to, id);
      if (!queued.has(to)) {
        queued.add(to);
        queue.push(to);
      }
    }
  }
  return value;
}

const yearOf = (sort: number) => Math.floor(sort / 10000);

export function workOutLiving(
  tree: LivingTree,
  opts: { limitYears?: number; currentYear?: number } = {},
): Map<string, LivingStatus> {
  const currentYear = opts.currentYear ?? new Date().getFullYear();
  /** Born before this year: past the family's limit. */
  const cutoff = currentYear - (opts.limitYears ?? DEFAULT_LIVING_YEARS) + 1;

  const sexOf = new Map(tree.persons.map((p) => [p.id, p.sex]));
  const partnersOf = new Map(tree.families.map((f) => [
    f.id,
    [f.partner1Id, f.partner2Id].map((id) => (id && sexOf.has(id) ? id : null)),
  ]));

  // 1. What the dates say about each person's own birth.
  /** Latest and earliest year of a birth on record. With two on record, the wider range. */
  const bornBy = new Map<string, number>();
  const bornFrom = new Map<string, number>();
  const openEnd = new Set<string>();
  const openStart = new Set<string>();
  const dead = new Set<string>();
  /** The dead with a date to it. An event without one can be a leftover of a cleared form. */
  const diedOn = new Set<string>();
  /** Latest year in which the person died. */
  const diedBy = new Map<string, number>();
  /** Latest birth that their other dated events allow: nobody is in a census before they are born. */
  const seenBy = new Map<string, number>();
  /** The same from the death of a partner or a parent. */
  const relativeDiedBy = new Map<string, number>();
  const lower = (map: Map<string, number>, id: string, year: number) => map.set(id, Math.min(map.get(id) ?? Infinity, year));

  for (const e of tree.events) {
    const people = e.personId ? [e.personId] : e.familyId ? partnersOf.get(e.familyId) ?? [] : [];
    const first = e.dateSort ? yearOf(e.dateSort) : null;
    const last = first === null || e.dateModifier === 'after' ? null : Math.max(first, e.dateEndSort ? yearOf(e.dateEndSort) : first);
    for (const id of people) {
      if (!id || !sexOf.has(id)) continue;
      if (e.personId && DEATH_EVENTS.has(e.eventType)) {
        dead.add(id);
        if (first !== null) diedOn.add(id);
        if (last !== null) lower(diedBy, id, last);
      }
      if (first === null) continue;
      if (e.personId && e.eventType === 'birth') {
        if (last === null) openEnd.add(id);
        else bornBy.set(id, Math.max(bornBy.get(id) ?? -Infinity, last));
        if (e.dateModifier === 'before') openStart.add(id);
        else lower(bornFrom, id, first);
      } else if (last !== null) {
        lower(seenBy, id, COUPLE_EVENTS.has(e.eventType) ? last - MIN_PARENT_AGE : last);
      }
    }
  }
  for (const id of openEnd) bornBy.delete(id);
  for (const id of openStart) bornFrom.delete(id);

  // 2. Who is related to whom.
  const edges = new Map<string, Edge[]>();
  const link = (from: string, to: string, relation: Edge['relation']) => {
    const list = edges.get(from);
    if (list) list.push({ to, relation });
    else edges.set(from, [{ to, relation }]);
  };
  for (const [a, b] of partnersOf.values()) {
    if (!a || !b || a === b) continue;
    for (const [one, other] of [[a, b], [b, a]]) {
      link(one, other, 'spouse');
      if (diedBy.has(one)) lower(relativeDiedBy, other, diedBy.get(one)! - MIN_PARENT_AGE);
    }
  }
  for (const c of tree.childLinks) {
    const parents = partnersOf.get(c.familyId);
    if (!parents || !sexOf.has(c.personId)) continue;
    if (!parents[0] && !parents[1]) {
      // Unknown parents: the family stands in for them, so that every child is one gap from every other.
      const siblings = `siblings:${c.familyId}`;
      link(c.personId, siblings, 'siblings');
      link(siblings, c.personId, 'sibling');
      continue;
    }
    for (const [i, parentId] of parents.entries()) {
      if (!parentId || parentId === c.personId) continue;
      if (NOT_BY_BIRTH.has((i === 0 ? c.relationshipToParent1 : c.relationshipToParent2) ?? '')) continue;
      link(c.personId, parentId, 'parent');
      link(parentId, c.personId, sexOf.get(parentId) === 'F' ? 'mother' : 'father');
      // Born at the latest some months after the father's death.
      if (diedBy.has(parentId)) lower(relativeDiedBy, c.personId, diedBy.get(parentId)! + 1);
    }
  }

  // 3. The latest and the earliest possible birth of everyone.
  const saidAlive = new Set(tree.persons.filter((p) => p.stated === true && !diedOn.has(p.id)).map((p) => p.id));
  const latestStart = new Map<string, number>();
  const earliestStart = new Map<string, number>();
  for (const { id } of tree.persons) {
    // Whoever is in the tree has been born. If someone says a person is alive, old
    // dates around them are not held against them or passed on through them.
    const others = saidAlive.has(id) ? [] : [seenBy.get(id), diedBy.get(id), relativeDiedBy.get(id)];
    latestStart.set(id, bornBy.get(id) ?? Math.min(currentYear, ...others.filter((y) => y !== undefined)));
    const from = bornFrom.get(id) ?? (saidAlive.has(id) ? currentYear - LONGEST_LIFE : undefined);
    if (from !== undefined) earliestStart.set(id, -from);
  }
  const latestFixed = new Set([...bornBy.keys(), ...saidAlive]);
  const earliestFixed = new Set(bornFrom.keys());
  const latestExtreme = spread(latestStart, latestFixed, edges, sexOf, EXTREME, false);
  const latestOrdinary = spread(latestStart, latestFixed, edges, sexOf, ORDINARY, false);
  // No slack here: this one only decides between "living" and "unknown", which are equally private.
  const earliestOrdinary = spread(earliestStart, earliestFixed, edges, sexOf, ORDINARY, true);

  // 4. The status.
  const out = new Map<string, LivingStatus>();
  for (const { id, stated } of tree.persons) {
    if (dead.has(id) && !saidAlive.has(id)) {
      out.set(id, { isLiving: false, source: stated === false ? 'stated' : 'dates' });
      continue;
    }
    if (stated !== null) {
      out.set(id, { isLiving: stated, source: 'stated' });
      continue;
    }
    const latest = bornBy.get(id) ?? Math.min(latestExtreme.get(id)!, latestOrdinary.get(id)! + SLACK);
    const earliest = bornFrom.get(id) ?? -(earliestOrdinary.get(id) ?? Infinity);
    if (latest < cutoff && earliest < cutoff) {
      const own = bornBy.has(id) || (seenBy.get(id) ?? Infinity) < cutoff;
      out.set(id, { isLiving: false, source: own ? 'dates' : 'relatives' });
    } else if (latest >= cutoff && earliest >= cutoff) {
      out.set(id, { isLiving: true, source: bornFrom.has(id) ? 'dates' : 'relatives' });
    } else {
      // Nothing to go on, or dates that contradict each other.
      out.set(id, { isLiving: true, source: 'none' });
    }
  }
  return out;
}
