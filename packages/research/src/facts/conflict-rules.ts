import { parseDateInput, type ParsedDateInput } from '@ancstra/shared';

/**
 * The one set of rules for "do these facts contradict each other?", used by
 * detectConflicts (facts about a person) and detectFactsheetConflicts (facts
 * in a factsheet). Nothing here changes a stored value; it only says whether
 * two values are the same, compatible (one is just less precise or loosely
 * dated) or in conflict. Only 'conflict' blocks promotion.
 *
 * Every rule can only turn a former conflict into a non-conflict, with one
 * exception that was already a conflict: three or more different parents.
 */

export type ValueRelation = 'same' | 'compatible' | 'conflict';

/** Fact types that naturally have several values and never conflict. */
export const MULTI_VALUED_TYPES = ['residence', 'occupation', 'child_name', 'sibling_name', 'other'] as const;

/** A person has at most this many distinct parents (father and mother). */
export const MAX_PARENTS = 2;

/** An approximate date ("abt 1903") is read as the year plus or minus this many. */
export const APPROXIMATE_YEARS = 2;

const MARRIAGE_TYPES = new Set(['spouse_name', 'marriage_date', 'marriage_place']);

export function isMultiValuedType(factType: string): boolean {
  return (MULTI_VALUED_TYPES as readonly string[]).includes(factType);
}

// ---------------------------------------------------------------- values

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

// "д. Тестовка", "дер.Тестовка", "село Тестовка", "wieś Testowo", "m. Testowo".
const PLACE_PREFIX = /^(?:(?:д|дер|с|d|v|m|г|гор)\.\s*|(?:село|дер|wieś|wies)\s+)/;

/** A place name without its settlement-type prefix, per comma-separated part. The rest stays exact. */
function normalizePlace(value: string): string {
  return collapse(value)
    .split(',')
    .map((part) => part.trim().replace(PLACE_PREFIX, '').trim())
    .join(', ');
}

type DateInterval = { lo: number; hi: number };

function yearOf(sort: number): number {
  return Math.floor(sort / 10000);
}

/** Earliest and latest day (YYYYMMDD) a plain, unqualified date string can mean. */
function plainInterval(plain: string): DateInterval | null {
  const parsed = parseDateInput(plain);
  if (!parsed || parsed.qualifier) return null;
  const y = yearOf(parsed.sort);
  if (/^\d{3,4}$/.test(parsed.value)) return { lo: y * 10000 + 101, hi: y * 10000 + 1231 };
  if (/^[A-Z][a-z]{2} \d{3,4}$/.test(parsed.value)) {
    const month = Math.floor((parsed.sort % 10000) / 100);
    return { lo: y * 10000 + month * 100 + 1, hi: y * 10000 + month * 100 + 31 };
  }
  return { lo: parsed.sort, hi: parsed.sort };
}

function dateInterval(parsed: ParsedDateInput): DateInterval | null {
  const { qualifier, value } = parsed;
  if (qualifier === 'BET') {
    const [from, to] = value.replace(/^BET /, '').split(' AND ');
    const a = plainInterval(from);
    const b = plainInterval(to);
    return a && b ? { lo: a.lo, hi: b.hi } : null;
  }
  const base = plainInterval(qualifier ? value.slice(qualifier.length + 1) : value);
  if (!base) return null;
  const slack = APPROXIMATE_YEARS * 10000;
  switch (qualifier) {
    case 'ABT':
    case 'EST':
    case 'CAL':
      return { lo: base.lo - slack, hi: base.hi + slack };
    case 'BEF':
      return { lo: 0, hi: base.lo - 1 };
    case 'AFT':
      return { lo: base.hi + 1, hi: 99991231 };
    default:
      return base;
  }
}

/**
 * The earliest and latest day (YYYYMMDD) a date string can mean, or null when
 * it cannot be read. `lo` is 0 for "bef …" and `hi` is 99991231 for "aft …".
 * Used by the same code that decides whether two dates conflict.
 */
export function parseDateRange(value: string): { lo: number; hi: number } | null {
  const parsed = parseDateInput(value);
  return (parsed && dateInterval(parsed)) ?? null;
}

function compareDates(a: string, b: string): ValueRelation {
  const pa = parseDateInput(a);
  const pb = parseDateInput(b);
  const ia = pa && dateInterval(pa);
  const ib = pb && dateInterval(pb);
  // A date the parser cannot read is only the same as itself.
  if (!pa || !pb || !ia || !ib) return collapse(a) === collapse(b) ? 'same' : 'conflict';
  if (pa.value === pb.value) return 'same';
  // Overlapping ranges are compatible: two exact dates that overlap differ only in
  // precision ("1903", "12 Mar 1903"); a loose date ("abt", "bef", "bet") that
  // overlaps another is not contradicted by it.
  return ia.lo <= ib.hi && ib.lo <= ia.hi ? 'compatible' : 'conflict';
}

/**
 * Compare two values of one fact type.
 *  - Whitespace and letter case never matter.
 *  - Places: a settlement-type prefix is ignored ("д. Тестовка" = "Тестовка");
 *    different place names are never the same place.
 *  - Dates: "1903", "abt 1903", "около 1903", "12 MAR 1903" are compatible;
 *    "1903" and "1911" conflict; "abt 1903" and "1905" are compatible within
 *    two years; two different full dates conflict.
 *  - Everything else is the same or in conflict.
 */
export function compareFactValues(factType: string, a: string, b: string): ValueRelation {
  if (collapse(a) === collapse(b)) return 'same';
  if (factType.endsWith('_date')) return compareDates(a, b);
  if (factType.endsWith('_place') || factType === 'residence') {
    return normalizePlace(a) === normalizePlace(b) ? 'same' : 'conflict';
  }
  return 'conflict';
}

// ------------------------------------------------------------ fact sets

export interface RuleFact {
  id: string;
  factType: string;
  factValue: string;
  /** The document the fact was read from; groups facts of one marriage. */
  researchItemId: string | null;
  /** false = rejected by the user. Rejected facts do not count as extra parents. */
  accepted?: boolean | null;
}

export interface FactFinding<F extends RuleFact = RuleFact> {
  factType: string;
  /** Every fact compared in this group (including ones that agree). */
  facts: F[];
  /** The pairs inside it that really contradict each other. */
  conflictingPairs: Array<[F, F]>;
}

export interface CompatiblePair<F extends RuleFact = RuleFact> {
  factType: string;
  facts: [F, F];
}

export interface FactAnalysis<F extends RuleFact = RuleFact> {
  /** Groups holding at least one real conflict. */
  conflicts: Array<FactFinding<F>>;
  /** Pairs that differ only in precision or looseness; shown, never blocking. */
  compatible: Array<CompatiblePair<F>>;
}

/** Does a conflict still need a decision (some fact in it is neither accepted nor rejected)? */
export function isUnresolved(finding: FactFinding): boolean {
  return finding.facts.some((f) => f.accepted == null);
}

/**
 * Find the conflicts and the compatible pairs in a set of facts that all
 * describe one person.
 *
 * Cardinality rules:
 *  - parent_name: up to two distinct parents (after 'same' grouping) is
 *    normal; three or more conflict.
 *  - spouse_name, marriage_date, marriage_place: facts from one document
 *    belong to one marriage, and documents that name the same spouse describe
 *    the same marriage. Different spouses are different marriages and never
 *    conflict. Inside one marriage a different date or place conflicts. A
 *    document that names two spouses cannot say which date belongs to whom,
 *    so its dates and places are not compared.
 *  - MULTI_VALUED_TYPES never conflict.
 *  - Any other type is single-valued: two values that are not 'same' or
 *    'compatible' conflict.
 */
export function analyzeFacts<F extends RuleFact>(facts: F[]): FactAnalysis<F> {
  const conflicts: Array<FactFinding<F>> = [];
  const compatible: Array<CompatiblePair<F>> = [];

  const compareGroup = (factType: string, group: F[]) => {
    const pairs: Array<[F, F]> = [];
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [a, b] = group[i].id < group[j].id ? [group[i], group[j]] : [group[j], group[i]];
        const relation = compareFactValues(factType, a.factValue, b.factValue);
        if (relation === 'conflict') pairs.push([a, b]);
        else if (relation === 'compatible') compatible.push({ factType, facts: [a, b] });
      }
    }
    if (pairs.length > 0) conflicts.push({ factType, facts: group, conflictingPairs: pairs });
  };

  const byType = new Map<string, F[]>();
  for (const fact of facts) {
    if (isMultiValuedType(fact.factType) || MARRIAGE_TYPES.has(fact.factType)) continue;
    const group = byType.get(fact.factType) ?? [];
    group.push(fact);
    byType.set(fact.factType, group);
  }

  for (const [factType, group] of byType) {
    if (factType === 'parent_name') compareParents(group, conflicts);
    else compareGroup(factType, group);
  }

  for (const marriage of groupMarriages(facts)) {
    if (marriage.spouses.size > 1) continue;
    for (const factType of ['marriage_date', 'marriage_place']) {
      const group = marriage.facts.filter((f) => f.factType === factType);
      if (group.length > 1) compareGroup(factType, group);
    }
  }

  return { conflicts, compatible };
}

function compareParents<F extends RuleFact>(group: F[], out: Array<FactFinding<F>>) {
  // Distinct parents among facts that were not rejected.
  const classes: F[][] = [];
  for (const fact of group.filter((f) => f.accepted !== false)) {
    const known = classes.find((c) => compareFactValues('parent_name', c[0].factValue, fact.factValue) === 'same');
    if (known) known.push(fact);
    else classes.push([fact]);
  }
  if (classes.length <= MAX_PARENTS) return;
  const pairs: Array<[F, F]> = [];
  for (let i = 0; i < classes.length; i++) {
    for (let j = i + 1; j < classes.length; j++) {
      const [a, b] = classes[i][0].id < classes[j][0].id ? [classes[i][0], classes[j][0]] : [classes[j][0], classes[i][0]];
      pairs.push([a, b]);
    }
  }
  out.push({ factType: 'parent_name', facts: group, conflictingPairs: pairs });
}

interface Marriage<F extends RuleFact> {
  facts: F[];
  /** Distinct spouse names (normalized) among its facts. */
  spouses: Set<string>;
}

/** Marriage facts grouped by document, merging documents that name the same spouse. */
function groupMarriages<F extends RuleFact>(facts: F[]): Array<Marriage<F>> {
  const marriageFacts = facts.filter((f) => MARRIAGE_TYPES.has(f.factType));
  const key = (f: F) => f.researchItemId ?? '';
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const p = parent.get(k) ?? k;
    if (p === k) return k;
    const root = find(p);
    parent.set(k, root);
    return root;
  };
  for (const f of marriageFacts) parent.set(key(f), find(key(f)));
  const firstBySpouse = new Map<string, string>();
  for (const f of marriageFacts) {
    if (f.factType !== 'spouse_name') continue;
    const spouse = collapse(f.factValue);
    const seen = firstBySpouse.get(spouse);
    if (seen === undefined) firstBySpouse.set(spouse, key(f));
    else parent.set(find(key(f)), find(seen));
  }
  const byRoot = new Map<string, Marriage<F>>();
  for (const f of marriageFacts) {
    const root = find(key(f));
    const m = byRoot.get(root) ?? { facts: [], spouses: new Set<string>() };
    m.facts.push(f);
    if (f.factType === 'spouse_name') m.spouses.add(collapse(f.factValue));
    byRoot.set(root, m);
  }
  return [...byRoot.values()];
}
