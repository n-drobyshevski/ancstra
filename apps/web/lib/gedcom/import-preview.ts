import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { RULED_OUT_COLUMNS, notOursOf, type RuledOutColumns, type FamilyDatabase } from '@ancstra/db';
import { LIKELY_DUPLICATE_SCORE, scoreFactsheetAgainstPerson, type DuplicateMatch } from '@ancstra/research';
import { normalizeName } from '@ancstra/shared/name-normalize';
import { parseGedcomString } from './parse';
import { mapGedcomToImport } from './mapper';
import type { GedcomImportData } from './types';

/**
 * Normalised form of a GEDCOM text for hashing: no byte-order mark, LF line
 * endings, no trailing whitespace. The same file saved with CRLF or LF hashes
 * the same; any other difference changes the hash.
 */
export function normaliseGedcomText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd();
}

/** sha-256 of the family id and the normalised text: a preview of one file for one family. */
export function importHash(familyId: string, text: string): string {
  return createHash('sha256').update(familyId).update('\n').update(normaliseGedcomText(text)).digest('hex');
}

export function parseGedcomForImport(text: string): GedcomImportData {
  return mapGedcomToImport(parseGedcomString(normaliseGedcomText(text)));
}

/** Warnings as plain strings, with the SOUR count the mapper tracks but does not report. */
export function importWarnings(data: GedcomImportData, maxListed = 25): string[] {
  const out: string[] = [];
  if (data.stats.skippedSources > 0) {
    out.push(`${data.stats.skippedSources} source records are not imported: GEDCOM SOUR records and citations are skipped.`);
  }
  const living = data.persons.filter((p) => p.isLiving).length;
  if (living > 0) {
    out.push(`${living} people are treated as possibly living (no death event and no birth date older than the living threshold); the connector shows them as ids only.`);
  }
  const parser = data.warnings.map((w) => `${w.type}: ${w.message}${w.xref ? ` (${w.xref})` : ''}`);
  out.push(...parser.slice(0, maxListed));
  if (parser.length > maxListed) out.push(`…and ${parser.length - maxListed} more parser warnings.`);
  return out;
}

export interface ImportDuplicate {
  /** The record's id in the GEDCOM file. */
  xref: string;
  /** The file's name for the person (it is the caller's own text). */
  fileName: string;
  match: DuplicateMatch;
}

/** Comparisons the duplicate check may make before it stops and says so. */
const MAX_COMPARISONS = 150_000;
const MAX_LISTED = 25;

const surnameKey = (surname: string) => normalizeName(surname).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3);

interface Candidate extends RuledOutColumns {
  personId: string;
  givenName: string;
  surname: string;
  sex: string | null;
  isLiving: number;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
}

/**
 * Probable duplicates between a file and the people already in the tree,
 * scored by the same matcher that compares factsheets with the tree. People
 * are only compared when their surnames start alike, and the check stops after
 * `MAX_COMPARISONS` (reported in `truncated`). The caller masks the matches.
 */
export async function findImportDuplicates(
  db: FamilyDatabase,
  data: GedcomImportData,
): Promise<{ duplicates: ImportDuplicate[]; total: number; truncated: boolean }> {
  const candidates = await db.all<Candidate>(sql`
    SELECT person_id AS personId, given_name AS givenName, surname, sex, is_living AS isLiving,
           birth_date AS birthDate, death_date AS deathDate, birth_place AS birthPlace, ${RULED_OUT_COLUMNS}
    FROM person_summary
  `);
  if (candidates.length === 0 || data.persons.length === 0) return { duplicates: [], total: 0, truncated: false };

  const buckets = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const key = surnameKey(c.surname);
    buckets.set(key, [...(buckets.get(key) ?? []), c]);
  }

  const primaryName = new Map(data.names.filter((n) => n.isPrimary).map((n) => [n.personId, n]));
  const eventsByPerson = new Map<string, GedcomImportData['events']>();
  for (const e of data.events) {
    if (e.personId) eventsByPerson.set(e.personId, [...(eventsByPerson.get(e.personId) ?? []), e]);
  }

  const found: ImportDuplicate[] = [];
  let comparisons = 0;
  let truncated = false;
  for (const p of data.persons) {
    const name = primaryName.get(p.id);
    if (!name) continue;
    const pool = buckets.get(surnameKey(name.surname));
    if (!pool) continue;
    if (comparisons + pool.length > MAX_COMPARISONS) {
      truncated = true;
      break;
    }
    comparisons += pool.length;
    const evs = eventsByPerson.get(p.id) ?? [];
    const birth = evs.find((e) => e.eventType === 'birth');
    const death = evs.find((e) => e.eventType === 'death');
    const facts = [
      { factType: 'given_name', factValue: name.givenName },
      { factType: 'surname', factValue: name.surname },
      ...(p.sex !== 'U' ? [{ factType: 'sex', factValue: p.sex }] : []),
      ...(birth?.dateOriginal ? [{ factType: 'birth_date', factValue: birth.dateOriginal }] : []),
      ...(birth?.placeText ? [{ factType: 'birth_place', factValue: birth.placeText }] : []),
      ...(death?.dateOriginal ? [{ factType: 'death_date', factValue: death.dateOriginal }] : []),
    ].filter((f) => f.factValue.trim() !== '');
    if (facts.length === 0) continue;

    let best: DuplicateMatch | null = null;
    for (const c of pool) {
      const r = scoreFactsheetAgainstPerson(facts, {
        givenName: c.givenName, surname: c.surname, sex: c.sex,
        birthDate: c.birthDate, deathDate: c.deathDate, birthPlace: c.birthPlace,
      });
      if (r.score < LIKELY_DUPLICATE_SCORE || (best && r.score <= best.score)) continue;
      best = {
        personId: c.personId, givenName: c.givenName, surname: c.surname, living: Boolean(c.isLiving),
        score: r.score, matchedFields: r.matchedFields, matched: r.matched, contradicts: r.contradicts, missing: r.missing,
        ...(c.isLiving ? {} : { details: r.details }),
        ...notOursOf(c),
      };
    }
    if (best) found.push({ xref: p.xref, fileName: `${name.givenName} ${name.surname}`.trim(), match: best });
  }

  found.sort((a, b) => b.match.score - a.match.score);
  return { duplicates: found.slice(0, MAX_LISTED), total: found.length, truncated };
}

/** People in the tree, without those who are not ours. */
export async function countTreePersons(db: FamilyDatabase): Promise<number> {
  const rows = await db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM persons WHERE deleted_at IS NULL AND ruled_out_at IS NULL`);
  return Number(rows[0]?.n ?? 0);
}
