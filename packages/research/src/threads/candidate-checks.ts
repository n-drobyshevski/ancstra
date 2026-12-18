import { parseDateRange } from '../facts/conflict-rules';
import type { DateCheckVerdict } from '@ancstra/db/vocab';

/**
 * Date plausibility between a candidate and a target: can this person be the
 * parent of that child, can these two have married. Pure functions over date
 * strings (read with the same parser as the conflict rules). A check returns
 * `impossible` or `ok` only when every reading of a loose date ("abt 1850",
 * "bef 1800") gives the same answer; otherwise `unknown`. Nothing here ranks
 * or picks a candidate.
 */

export interface PersonDates {
  sex: 'M' | 'F' | 'U';
  birth: string | null;
  death: string | null;
  marriages: string[];
}

export interface DateCheck {
  check: string;
  verdict: DateCheckVerdict;
  detail: string;
}

/** A parent younger than this at the child's birth is impossible. */
export const MIN_PARENT_AGE = 12;
/** Oldest a father can be at a child's birth; older is impossible. */
export const MAX_FATHER_AGE = 70;
/** Oldest a mother can be at a child's birth; older is impossible. */
export const MAX_MOTHER_AGE = 55;
/** Ages that are possible but unlikely: below SOFT_MIN_AGE, or above these. */
export const SOFT_MIN_AGE = 15;
export const SOFT_MAX_FATHER_AGE = 60;
export const SOFT_MAX_MOTHER_AGE = 50;
/** A father may die this many years before his child is born (posthumous birth). */
export const FATHER_DEATH_GRACE_YEARS = 1;
/** Marrying younger than this is impossible. */
export const MIN_MARRIAGE_AGE = 12;

type Range = { lo: number; hi: number };

const OPEN_LO = 0;
const OPEN_HI = 99991231;

/** Whole years from day `a` to day `b` (YYYYMMDD); -Infinity/Infinity for an open end. */
function yearsBetween(a: number, b: number): number {
  if (a === OPEN_LO) return Infinity; // an unbounded-early start: any age
  if (a === OPEN_HI) return -Infinity;
  if (b === OPEN_LO) return -Infinity;
  if (b === OPEN_HI) return Infinity;
  let years = Math.floor(b / 10000) - Math.floor(a / 10000);
  if (b % 10000 < a % 10000) years -= 1;
  return years;
}

/** The smallest and largest whole-year age between two dates read as ranges. */
function ageBounds(from: Range, to: Range): { min: number; max: number } {
  // Youngest: from as late, to as early as possible. Oldest: the reverse.
  return { min: yearsBetween(from.hi, to.lo), max: yearsBetween(from.lo, to.hi) };
}

function range(value: string | null | undefined): Range | null {
  return value ? parseDateRange(value) : null;
}

const unknown = (check: string, detail: string): DateCheck => ({ check, verdict: 'unknown', detail });

function ageVerdict(age: { min: number; max: number }, minOk: number, maxOk: number, softMin: number, softMax: number): DateCheckVerdict {
  if (age.max < minOk || age.min > maxOk) return 'impossible';
  if (age.min >= minOk && age.max <= maxOk) {
    if (age.max < softMin || age.min > softMax) return 'unlikely';
    return 'ok';
  }
  return 'unknown';
}

/** When the answer depends on the sex and it is not known, agree only if both sexes give the same verdict. */
function bySex(sex: PersonDates['sex'], male: () => DateCheckVerdict, female: () => DateCheckVerdict): DateCheckVerdict {
  if (sex === 'M') return male();
  if (sex === 'F') return female();
  const m = male();
  const f = female();
  return m === f ? m : 'unknown';
}

/** Checks of one parent against one child. */
export function checkParentChild(parent: PersonDates, child: PersonDates): DateCheck[] {
  const checks: DateCheck[] = [];
  const pb = range(parent.birth);
  const pd = range(parent.death);
  const cb = range(child.birth);

  // 1. The parent was born before the child.
  if (!pb || !cb) {
    checks.push(unknown('parent_born_before_child', 'A birth date is missing or unreadable.'));
  } else {
    const verdict: DateCheckVerdict = pb.lo >= cb.hi ? 'impossible' : pb.hi < cb.lo ? 'ok' : 'unknown';
    checks.push({ check: 'parent_born_before_child', verdict, detail: `Parent born ${parent.birth}; child born ${child.birth}.` });
  }

  // 2. The parent's age at the child's birth.
  if (!pb || !cb) {
    checks.push(unknown('parent_age_at_birth', 'A birth date is missing or unreadable.'));
  } else {
    const age = ageBounds(pb, cb);
    const verdict = bySex(
      parent.sex,
      () => ageVerdict(age, MIN_PARENT_AGE, MAX_FATHER_AGE, SOFT_MIN_AGE, SOFT_MAX_FATHER_AGE),
      () => ageVerdict(age, MIN_PARENT_AGE, MAX_MOTHER_AGE, SOFT_MIN_AGE, SOFT_MAX_MOTHER_AGE),
    );
    const years = Number.isFinite(age.min) && Number.isFinite(age.max) ? (age.min === age.max ? `${age.min}` : `${age.min}-${age.max}`) : 'unbounded';
    checks.push({
      check: 'parent_age_at_birth',
      verdict,
      detail: `Parent born ${parent.birth}; child born ${child.birth}: parent was ${years} at the birth (sex ${parent.sex}; allowed ${MIN_PARENT_AGE}-${MAX_FATHER_AGE} for a father, ${MIN_PARENT_AGE}-${MAX_MOTHER_AGE} for a mother).`,
    });
  }

  // 3. The parent was alive (a father: or died at most a year before) at the birth.
  if (!pd || !cb) {
    checks.push(unknown('parent_alive_at_birth', 'A death date is missing or unreadable, or the child has no birth date.'));
  } else {
    const grace = FATHER_DEATH_GRACE_YEARS * 10000;
    const mother = (): DateCheckVerdict => (pd.hi < cb.lo ? 'impossible' : pd.lo >= cb.hi ? 'ok' : 'unknown');
    const father = (): DateCheckVerdict => (pd.hi + grace < cb.lo ? 'impossible' : pd.lo + grace >= cb.hi ? 'ok' : 'unknown');
    checks.push({
      check: 'parent_alive_at_birth',
      verdict: bySex(parent.sex, father, mother),
      detail: `Parent died ${parent.death}; child born ${child.birth} (a mother must be alive at the birth, a father at most ${FATHER_DEATH_GRACE_YEARS} year before).`,
    });
  }
  return checks;
}

function marriageChecks(who: 'candidate' | 'target', person: PersonDates, marriages: string[]): DateCheck {
  const check = 'married_before_12';
  const birth = range(person.birth);
  const dates = marriages.map((m) => ({ text: m, range: range(m) })).filter((m): m is { text: string; range: Range } => m.range !== null);
  if (!birth || dates.length === 0) return unknown(check, `The ${who}'s birth date or a marriage date is missing or unreadable.`);
  const rank: Record<DateCheckVerdict, number> = { impossible: 3, unlikely: 2, unknown: 1, ok: 0 };
  let worst: DateCheckVerdict = 'ok';
  for (const m of dates) {
    const age = ageBounds(birth, m.range);
    const v = ageVerdict(age, MIN_MARRIAGE_AGE, Infinity, SOFT_MIN_AGE, Infinity);
    if (rank[v] > rank[worst]) worst = v;
  }
  return { check, verdict: worst, detail: `The ${who} was born ${person.birth}; marriage ${dates.map((d) => d.text).join(', ')} (must be at least ${MIN_MARRIAGE_AGE}).` };
}

/** Checks of a candidate spouse against the target: nobody marries before 12. Marriage dates of both sides are used. */
export function checkSpouses(candidate: PersonDates, target: PersonDates): DateCheck[] {
  const marriages = [...new Set([...candidate.marriages, ...target.marriages])];
  return [marriageChecks('candidate', candidate, marriages), marriageChecks('target', target, marriages)];
}

/** Nobody lives longer than this; a lifespan over it is impossible. */
export const MAX_AGE = 110;
/** A lifespan over this is possible but unlikely. */
export const SOFT_MAX_AGE = 100;

/**
 * Checks within one person's own dates: died before being born, older than
 * 110 at death, married before 12. A missing or loose date gives `unknown`.
 */
export function checkLifespan(person: PersonDates): DateCheck[] {
  const checks: DateCheck[] = [];
  const birth = range(person.birth);
  const death = range(person.death);
  if (!birth || !death) {
    checks.push(unknown('died_after_birth', 'A birth or death date is missing or unreadable.'));
    checks.push(unknown('age_at_death', 'A birth or death date is missing or unreadable.'));
  } else {
    const order: DateCheckVerdict = death.hi < birth.lo ? 'impossible' : death.lo >= birth.hi ? 'ok' : 'unknown';
    checks.push({ check: 'died_after_birth', verdict: order, detail: `Born ${person.birth}; died ${person.death}.` });
    const age = ageBounds(birth, death);
    checks.push({
      check: 'age_at_death',
      verdict: order === 'impossible' ? 'unknown' : ageVerdict(age, 0, MAX_AGE, 0, SOFT_MAX_AGE),
      detail: `Born ${person.birth}; died ${person.death}: lived ${Number.isFinite(age.min) && Number.isFinite(age.max) ? (age.min === age.max ? `${age.min}` : `${age.min}-${age.max}`) : 'an unbounded number of'} years (more than ${MAX_AGE} is impossible, more than ${SOFT_MAX_AGE} unlikely).`,
    });
  }
  if (person.marriages.length > 0) checks.push(marriageChecks('candidate', person, person.marriages));
  return checks;
}
