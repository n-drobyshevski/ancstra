import { sql } from 'drizzle-orm';
import { RULED_OUT_COLUMNS, notOursOf, type Database, type RuledOutColumns } from '@ancstra/db';
import { computeMatchScore, defaultWeights, jaroWinkler } from '@ancstra/matching';
import { normalizeName } from '@ancstra/shared/name-normalize';
import { parseDateToSort } from '@ancstra/shared';
import { compareFactValues } from '../facts/conflict-rules';
import { pickFact, resolveName, resolveSex, type NameFact, type ResolvedName } from '../facts/name-from-facts';

export interface DuplicateMatch {
  personId: string;
  givenName: string;
  surname: string;
  /** The matched person may be living. Callers that talk to Claude must not show their name. */
  living: boolean;
  score: number;
  /** Legacy field labels ("name (exact)", "birth_date", …). Field names only, never values. */
  matchedFields: string[];
  /** Fields that agree: name, birth_date, death_date, birth_place, relatives. Names only. */
  matched: string[];
  /** Fields that disagree: name, patronymic, birth_date, death_date, birth_place, sex. Names only. */
  contradicts: string[];
  /** Fields that could not be compared because one side has no value. Names only. */
  missing: string[];
  /** Readable comparison with values. Left out for a living person. */
  details?: string[];
  /** Somebody decided that this person belongs to another family; see @ancstra/db ruled-out.ts. */
  notOurs?: { reason: string | null };
}

/** From this score a pair is listed as a likely duplicate. */
export const LIKELY_DUPLICATE_SCORE = 0.55;
/** At or above this a "create" would most likely duplicate a tree person. */
export const STRONG_DUPLICATE_SCORE = 0.95;
/** Matches below this are not returned. */
const LIST_SCORE = 0.4;
/** A name that is all that agrees never reaches this. */
const NAME_ONLY_MAX = 0.5;
/** A contradicting birth/death date, patronymic or sex keeps a pair below "likely". */
const CONTRADICTED_MAX = 0.5;
/** A birth place that differs entirely takes this off. */
const PLACE_CONTRADICTION_PENALTY = 0.15;
const RELATIVES_BONUS = 0.1;
const WEIGHTS = { name: 0.4, birthDate: 0.25, birthPlace: 0.2, deathDate: 0.15 } as const;

export interface Relatives {
  parents: string[];
  spouses: string[];
  siblings: string[];
}

/** A person of the tree as the scorer sees them (person_summary plus optional relatives). */
export interface PersonRecord {
  givenName: string;
  surname: string;
  sex?: string | null;
  birthDate?: string | null;
  deathDate?: string | null;
  birthPlace?: string | null;
  /** undefined/null = not loaded. */
  relatives?: Relatives | null;
}

export interface DuplicateScore {
  score: number;
  matched: string[];
  contradicts: string[];
  missing: string[];
  matchedFields: string[];
  details: string[];
}

// ------------------------------------------------------------------ names

// Patronymic endings, on names after normalisation (ё → е, lower case).
const PATRONYMIC = /(?:ович|евич|ьич|ич|овна|евна|ична|инична|ыч|овіч|евіч|авіч|яўна|ovich|evich|ovych|evych|ovna|evna|ivna|ich|ych)$/;

function words(text: string): string[] {
  return normalizeName(text).replace(/[.,'’"]/g, '').split(/[\s-]+/).filter(Boolean);
}

interface NameTokens {
  core: string[];
  patronymic: string[];
}

/**
 * Split a name into core words (given name, surname, middle names) and
 * patronymics. A patronymic is a later word of the given-name part ("Pyotr
 * Sergeevich"), or, when the name has three or more words, any word after the
 * first that ends like one; the last word of a two-word name is a surname.
 */
function tokenize(name: ResolvedName): NameTokens {
  const given = words(name.givenName);
  const all = [...given, ...words(name.surname)];
  const core: string[] = [];
  const patronymic: string[] = [];
  all.forEach((w, i) => {
    const isPatronymic = i >= 1 && w.length >= 5 && PATRONYMIC.test(w) && (i < given.length || all.length >= 3);
    (isPatronymic ? patronymic : core).push(w);
  });
  return { core, patronymic };
}

/**
 * Jaro-Winkler of two words stretched so that spelling variants stay high
 * and different names fall to zero: 1.0 → 1, 0.85 → 0.8, 0.6 and below → 0.
 */
function wordScore(a: string, b: string): number {
  if (a === b) return 1;
  const jw = jaroWinkler(a, b);
  if (jw >= 0.85) return 0.8 + ((jw - 0.85) / 0.15) * 0.2;
  return Math.max(0, ((jw - 0.6) / 0.25) * 0.8);
}

/**
 * Order-independent comparison of two word lists: words are paired one to
 * one, best pairs first. Returns the pair scores and the words left over.
 */
function alignWords(a: string[], b: string[]): { pairs: number[]; extra: number } {
  const options: Array<{ i: number; j: number; s: number }> = [];
  a.forEach((x, i) => b.forEach((y, j) => options.push({ i, j, s: wordScore(x, y) })));
  options.sort((p, q) => q.s - p.s);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const pairs: number[] = [];
  for (const o of options) {
    if (usedA.has(o.i) || usedB.has(o.j)) continue;
    usedA.add(o.i);
    usedB.add(o.j);
    pairs.push(o.s);
  }
  return { pairs, extra: Math.abs(a.length - b.length) };
}

interface NameComparison {
  score: number;
  exact: boolean;
  patronymic: 'match' | 'mismatch' | 'missing' | 'none';
}

function compareNames(a: ResolvedName, b: ResolvedName): NameComparison {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.core.length === 0 || tb.core.length === 0) return { score: 0, exact: false, patronymic: 'none' };
  const core = alignWords(ta.core, tb.core);
  // The weakest pair decides: "Pyotr Testov" is not "Ivan Testov". Unpaired words cost a little.
  let score = Math.min(...core.pairs) * Math.max(0.5, 1 - 0.1 * core.extra);
  let patronymic: NameComparison['patronymic'] = 'none';
  if (ta.patronymic.length > 0 && tb.patronymic.length > 0) {
    const best = Math.max(...alignWords(ta.patronymic, tb.patronymic).pairs);
    patronymic = best >= 0.5 ? 'match' : 'mismatch';
    if (patronymic === 'mismatch') score *= 0.3;
  } else if (ta.patronymic.length > 0 || tb.patronymic.length > 0) {
    patronymic = 'missing';
    score *= 0.95;
  }
  const exact = core.extra === 0 && core.pairs.every((p) => p === 1) && (patronymic === 'none' || patronymic === 'match');
  return { score, exact, patronymic };
}

/**
 * How well two free-text names agree, 0 to 1: the weakest word pair decides,
 * words in any order, extra words ignored ("Ivan" fully agrees with "Ivan Testov").
 */
export function relativeNameScore(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  const { pairs } = alignWords(wa, wb);
  return Math.min(...pairs);
}

/** Do two free-text relative names agree? ("Ivan" agrees with "Ivan Testov".) */
function relativeAgrees(a: string, b: string): boolean {
  return relativeNameScore(a, b) >= 0.8;
}

/** The words of a name as the matcher reads them: lower case, ё as е, no punctuation. */
export function nameWords(text: string): string[] {
  return words(text);
}

/** The patronymics in a name (see tokenize), as normalised words. */
export function patronymicsOf(name: ResolvedName): string[] {
  return tokenize(name).patronymic;
}

// ------------------------------------------------------------------ scoring

const RELATIVE_FACTS = [
  ['parent_name', 'parents'],
  ['spouse_name', 'spouses'],
  ['sibling_name', 'siblings'],
] as const;

function firstFact(facts: NameFact[], type: string): string | undefined {
  return pickFact(facts, type)?.factValue.trim() || undefined;
}

/**
 * Score one factsheet (its facts) against one person of the tree. Builds on
 * @ancstra/matching: Jaro-Winkler for name words, compareDates and
 * comparePlaces (through computeMatchScore) for dates and places.
 *
 *  - Names are compared word by word in any order, the patronymic apart:
 *    "Testov Pyotr" = "Pyotr Testov"; "Pyotr Sergeevich Testov" ≈ "Pyotr
 *    Testov"; two different patronymics contradict.
 *  - Fields with a value on only one side add nothing and are listed as missing.
 *  - A contradicting birth or death date, patronymic or sex keeps the pair
 *    below the likely threshold; a birth place that differs entirely takes
 *    0.15 off.
 *  - A pair where only the name agrees stays below 0.5, far from strong.
 * The returned lists hold field names; `details` carries the values.
 */
export function scoreFactsheetAgainstPerson(rawFacts: NameFact[], person: PersonRecord): DuplicateScore {
  const facts = rawFacts.filter((f) => f.accepted !== 0 && f.accepted !== false);
  const matched: string[] = [];
  const contradicts: string[] = [];
  const missing: string[] = [];
  const matchedFields: string[] = [];
  const details: string[] = [];
  let score = 0;

  // Name.
  const sheetName = resolveName(facts);
  const personName: ResolvedName = { givenName: person.givenName, surname: person.surname };
  const name = sheetName ? compareNames(sheetName, personName) : null;
  if (name && name.score >= 0.6) {
    matched.push('name');
    matchedFields.push(name.exact ? 'name (exact)' : 'name (partial)');
  } else if (name && name.score > 0) {
    matchedFields.push('name (weak)');
  } else {
    contradicts.push('name');
  }
  if (name) {
    score += WEIGHTS.name * name.score;
    details.push(`name: "${sheetName!.givenName} ${sheetName!.surname}" and "${person.givenName} ${person.surname}" (similarity ${name.score.toFixed(2)})`);
    if (name.patronymic === 'mismatch') contradicts.push('patronymic');
    if (name.patronymic === 'missing') missing.push('patronymic');
  } else {
    missing.push('name');
  }

  // Dates and places through the shared matcher.
  const sheet = {
    birthDate: firstFact(facts, 'birth_date'),
    deathDate: firstFact(facts, 'death_date'),
    birthPlace: firstFact(facts, 'birth_place'),
  };
  const sort = (v?: string | null) => (v ? parseDateToSort(v) ?? null : null);
  const parts = computeMatchScore(
    {
      localName: 'x', externalName: 'x',
      localBirthDate: sort(sheet.birthDate), externalBirthDate: sort(person.birthDate),
      localBirthPlace: sheet.birthPlace ?? null, externalBirthPlace: person.birthPlace ?? null,
      localDeathDate: sort(sheet.deathDate), externalDeathDate: sort(person.deathDate),
    },
    defaultWeights,
  ).components;

  const dateField = (field: 'birth_date' | 'death_date', weight: number, component: number, a?: string, b?: string | null) => {
    if (!a || !b || sort(a) === null || sort(b) === null) {
      missing.push(field);
      return;
    }
    // Overlapping readings ("abt 1850" and "12 May 1850") are at least within a year.
    const relation = compareFactValues(field, a, b);
    const s = relation === 'conflict' ? component : Math.max(component, 0.9);
    score += weight * s;
    details.push(`${field}: ${a} and ${b} (similarity ${s.toFixed(2)})`);
    if (s >= 0.75) {
      matched.push(field);
      matchedFields.push(field);
    } else if (s === 0) {
      contradicts.push(field);
    }
  };
  dateField('birth_date', WEIGHTS.birthDate, parts.birthDate, sheet.birthDate, person.birthDate);
  dateField('death_date', WEIGHTS.deathDate, parts.deathDate, sheet.deathDate, person.deathDate);

  if (!sheet.birthPlace || !person.birthPlace) {
    missing.push('birth_place');
  } else {
    // A settlement prefix ("д. Тестовка") is ignored by the shared conflict rules.
    const same = compareFactValues('birth_place', sheet.birthPlace, person.birthPlace) === 'same';
    const s = same ? 1 : parts.birthPlace;
    score += WEIGHTS.birthPlace * s;
    details.push(`birth_place: ${sheet.birthPlace} and ${person.birthPlace} (similarity ${s.toFixed(2)})`);
    if (s >= 0.8) {
      matched.push('birth_place');
      matchedFields.push('birth_place');
    } else if (s === 0) {
      contradicts.push('birth_place');
      score -= PLACE_CONTRADICTION_PENALTY;
    }
  }

  // Sex: only a disagreement counts.
  const sheetSex = resolveSex(facts);
  const personSex = (person.sex ?? 'U').toUpperCase();
  if (sheetSex === 'U' || personSex === 'U' || !['M', 'F'].includes(personSex)) missing.push('sex');
  else if (sheetSex !== personSex) contradicts.push('sex');

  // Relatives named by the factsheet that the tree knows too.
  const named = RELATIVE_FACTS.flatMap(([type, key]) => facts.filter((f) => f.factType === type).map((f) => ({ key, value: f.factValue })));
  if (named.length > 0) {
    if (!person.relatives) {
      missing.push('relatives');
    } else {
      const agreed = named.find((n) => person.relatives![n.key].some((r) => relativeAgrees(n.value, r)));
      if (agreed) {
        score += RELATIVES_BONUS;
        matched.push('relatives');
        matchedFields.push('relatives');
        details.push(`relatives: a ${agreed.key.replace(/s$/, '')} named "${agreed.value}" is in the tree too`);
      }
    }
  }

  const onlyName = matched.every((m) => m === 'name');
  if (['birth_date', 'death_date', 'patronymic', 'sex'].some((c) => contradicts.includes(c))) score = Math.min(score, CONTRADICTED_MAX);
  if (onlyName) score = Math.min(score, NAME_ONLY_MAX);
  return { score: Math.max(0, Math.min(score, 1)), matched, contradicts, missing, matchedFields, details };
}

// ------------------------------------------------------------------ database

interface CandidateRow extends RuledOutColumns {
  personId: string;
  givenName: string;
  surname: string;
  sex: string | null;
  isLiving: number;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
}

/** Names of the parents, spouses and siblings of the given people, by person id. Empty when the tree tables are absent. */
async function loadRelatives(db: Database, personIds: string[]): Promise<Map<string, Relatives>> {
  const out = new Map<string, Relatives>(personIds.map((id) => [id, { parents: [], spouses: [], siblings: [] }]));
  if (personIds.length === 0) return out;
  const ids = sql.join(personIds.map((id) => sql`${id}`), sql`, `);
  const name = (n: { given: string | null; surname: string | null }) => `${n.given ?? ''} ${n.surname ?? ''}`.trim();
  try {
    const parents = await db.all<{ pid: string; given: string | null; surname: string | null }>(sql`
      SELECT c.person_id AS pid, pn.given_name AS given, pn.surname AS surname
      FROM children c
      JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL
      JOIN person_names pn ON pn.person_id IN (f.partner1_id, f.partner2_id) AND pn.is_primary = 1
      WHERE c.person_id IN (${ids})`);
    for (const r of parents) out.get(r.pid)?.parents.push(name(r));
    const spouses = await db.all<{ pid: string; given: string | null; surname: string | null }>(sql`
      SELECT p.person_id AS pid, pn.given_name AS given, pn.surname AS surname
      FROM (SELECT partner1_id AS person_id, partner2_id AS other FROM families WHERE deleted_at IS NULL
            UNION ALL SELECT partner2_id, partner1_id FROM families WHERE deleted_at IS NULL) p
      JOIN person_names pn ON pn.person_id = p.other AND pn.is_primary = 1
      WHERE p.person_id IN (${ids})`);
    for (const r of spouses) out.get(r.pid)?.spouses.push(name(r));
    const siblings = await db.all<{ pid: string; given: string | null; surname: string | null }>(sql`
      SELECT c.person_id AS pid, pn.given_name AS given, pn.surname AS surname
      FROM children c
      JOIN children s ON s.family_id = c.family_id AND s.person_id <> c.person_id
      JOIN person_names pn ON pn.person_id = s.person_id AND pn.is_primary = 1
      WHERE c.person_id IN (${ids})`);
    for (const r of siblings) out.get(r.pid)?.siblings.push(name(r));
  } catch (err) {
    // A database without the tree tables (a bare test fixture) simply has no relatives.
    if (!/no such (table|column)/i.test(String(err))) throw err;
    return new Map();
  }
  return out;
}

/**
 * Check for potential duplicate persons in the tree matching a factsheet's
 * facts: name (any word order, patronymic aware), birth and death date, birth
 * place and named relatives. Each match says what agrees, what contradicts
 * and what is missing; see `scoreFactsheetAgainstPerson`.
 */
export async function checkDuplicates(
  db: Database,
  factsheetId: string,
): Promise<DuplicateMatch[]> {
  const facts = await db.all<{
    factType: string;
    factValue: string;
    accepted: number | null;
    confidence: string;
  }>(sql`
    SELECT fact_type as factType, fact_value as factValue, accepted, confidence
    FROM research_facts
    WHERE factsheet_id = ${factsheetId}
      AND (accepted IS NULL OR accepted = 1)
    ORDER BY fact_type
  `);

  const resolved = resolveName(facts);
  const hasName = !!resolved && `${resolved.givenName} ${resolved.surname}`.trim() !== '';
  if (!hasName && !firstFact(facts, 'birth_date')) {
    return []; // Not enough info to match
  }

  const candidates = await db.all<CandidateRow>(sql`
    SELECT person_id as personId, given_name as givenName, surname,
           sex, is_living as isLiving, birth_date as birthDate, death_date as deathDate, birth_place as birthPlace,
           ${RULED_OUT_COLUMNS}
    FROM person_summary
  `);

  const person = (c: CandidateRow, relatives?: Relatives | null): PersonRecord => ({
    givenName: c.givenName, surname: c.surname, sex: c.sex, birthDate: c.birthDate, deathDate: c.deathDate, birthPlace: c.birthPlace, relatives,
  });

  // First pass without relatives; relatives are read only for people who could still reach the list.
  const wantsRelatives = facts.some((f) => RELATIVE_FACTS.some(([t]) => t === f.factType));
  const first = candidates.map((c) => ({ c, result: scoreFactsheetAgainstPerson(facts, person(c)) }));
  const relatives = wantsRelatives
    ? await loadRelatives(db, first.filter((x) => x.result.matched.includes('name') || x.result.score + RELATIVES_BONUS >= LIST_SCORE).map((x) => x.c.personId))
    : new Map<string, Relatives>();

  const matches: DuplicateMatch[] = [];
  for (const { c, result: initial } of first) {
    const result = wantsRelatives && relatives.has(c.personId) ? scoreFactsheetAgainstPerson(facts, person(c, relatives.get(c.personId))) : initial;
    if (result.score < LIST_SCORE) continue;
    const living = Boolean(c.isLiving);
    matches.push({
      personId: c.personId,
      givenName: c.givenName,
      surname: c.surname,
      living,
      score: result.score,
      matchedFields: result.matchedFields,
      matched: result.matched,
      contradicts: result.contradicts,
      missing: result.missing,
      // Values stay out of the explanation for a living person.
      ...(living ? {} : { details: result.details }),
      ...notOursOf(c),
    });
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, 10);
}
