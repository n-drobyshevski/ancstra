import { cacheLife, cacheTag } from 'next/cache';
import { sql } from 'drizzle-orm';
import { getFamilyDb } from '../db';
import { getCachedTreeData } from './tree';
import { buildLifeChart, parseYear, type LifeChart } from '@/lib/dashboard/lives';
import {
  isDayPreciseDate,
  toAnniversaries,
  upcomingMonthDays,
  type Anniversary,
  type AnniversaryCandidate,
} from '@/lib/dashboard/overview';

/**
 * Data for the dashboard's tree overview, read from person_summary (one
 * indexed table kept current by refreshSummary on every mutation) instead of
 * re-deriving from events/names. Soft-deleted people are excluded by joining
 * persons, and so are unconfirmed ones: the overview is about the family itself.
 */

export interface TreeOverview {
  total: number;
  living: number;
  deceased: number;
  generations: number;
  surnameCount: number;
  surnames: { surname: string; count: number }[];
  placeCount: number;
  places: { place: string; count: number }[];
  coverage: {
    birthDate: number;
    birthPlace: number;
    /** Of the deceased only — living people have no death to record. */
    deathDate: number;
    sources: number;
    bothParents: number;
  };
}

export interface FrontierPerson {
  id: string;
  givenName: string;
  surname: string;
  sex: 'M' | 'F' | 'U';
  isLiving: boolean;
  birthDate: string | null;
  deathDate: string | null;
  parentCount: number;
}

export async function getCachedTreeOverview(dbFilename: string): Promise<TreeOverview> {
  'use cache';
  cacheLife('dashboard');
  cacheTag('dashboard-overview', 'persons', 'tree-data');

  const db = await getFamilyDb(dbFilename);
  const live = sql`person_summary ps JOIN persons p ON p.id = ps.person_id AND p.deleted_at IS NULL AND p.unconfirmed = 0`;

  const [totals, surnames, surnameCount, places, placeCount, depth] = await Promise.all([
    db.all<{
      total: number; living: number; deceased: number;
      with_birth_date: number; with_birth_place: number; deceased_with_death: number;
      with_source: number; both_parents: number;
    }>(sql`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN ps.is_living = 1 THEN 1 ELSE 0 END) AS living,
        SUM(CASE WHEN ps.is_living = 0 THEN 1 ELSE 0 END) AS deceased,
        SUM(CASE WHEN ps.birth_date IS NOT NULL AND ps.birth_date != '' THEN 1 ELSE 0 END) AS with_birth_date,
        SUM(CASE WHEN ps.has_birth_place = 1 THEN 1 ELSE 0 END) AS with_birth_place,
        SUM(CASE WHEN ps.is_living = 0 AND ps.has_death_event = 1 THEN 1 ELSE 0 END) AS deceased_with_death,
        SUM(CASE WHEN ps.sources_count > 0 THEN 1 ELSE 0 END) AS with_source,
        SUM(CASE WHEN ps.parent_count >= 2 THEN 1 ELSE 0 END) AS both_parents
      FROM ${live}
    `),
    db.all<{ surname: string; count: number }>(sql`
      SELECT ps.surname AS surname, COUNT(*) AS count
      FROM ${live}
      WHERE ps.surname != ''
      GROUP BY ps.surname
      ORDER BY count DESC, ps.surname ASC
      LIMIT 6
    `),
    db.all<{ n: number }>(sql`SELECT COUNT(DISTINCT ps.surname) AS n FROM ${live} WHERE ps.surname != ''`),
    db.all<{ place: string; count: number }>(sql`
      SELECT ps.birth_place AS place, COUNT(*) AS count
      FROM ${live}
      WHERE ps.birth_place IS NOT NULL AND ps.birth_place != ''
      GROUP BY ps.birth_place
      ORDER BY count DESC, ps.birth_place ASC
      LIMIT 5
    `),
    db.all<{ n: number }>(sql`
      SELECT COUNT(DISTINCT ps.birth_place) AS n FROM ${live}
      WHERE ps.birth_place IS NOT NULL AND ps.birth_place != ''
    `),
    db.all<{ d: number | null }>(sql`
      SELECT MAX(a.depth) AS d FROM ancestor_paths a
      JOIN persons p1 ON p1.id = a.ancestor_id AND p1.unconfirmed = 0
      JOIN persons p2 ON p2.id = a.descendant_id AND p2.unconfirmed = 0
    `),
  ]);

  const t = totals[0];
  const total = t?.total ?? 0;
  return {
    total,
    living: t?.living ?? 0,
    deceased: t?.deceased ?? 0,
    generations: total > 0 ? (depth[0]?.d ?? 0) + 1 : 0,
    surnameCount: surnameCount[0]?.n ?? 0,
    surnames,
    placeCount: placeCount[0]?.n ?? 0,
    places,
    coverage: {
      birthDate: t?.with_birth_date ?? 0,
      birthPlace: t?.with_birth_place ?? 0,
      deathDate: t?.deceased_with_death ?? 0,
      sources: t?.with_source ?? 0,
      bothParents: t?.both_parents ?? 0,
    },
  };
}

/**
 * The edge of the known tree: people with fewer than two recorded parents,
 * earliest-born first — the generation where research continues. People with
 * no birth date sort last, since there is no way to tell how far back they sit.
 */
export async function getCachedFrontier(
  dbFilename: string,
  limit = 5,
): Promise<{ people: FrontierPerson[]; total: number }> {
  'use cache';
  cacheLife('dashboard');
  cacheTag('dashboard-overview', 'persons', 'tree-data');

  const db = await getFamilyDb(dbFilename);
  const [rows, count] = await Promise.all([
    db.all<{
      id: string; given_name: string; surname: string; sex: 'M' | 'F' | 'U';
      is_living: number; birth_date: string | null; death_date: string | null; parent_count: number;
    }>(sql`
      SELECT ps.person_id AS id, ps.given_name, ps.surname, ps.sex, ps.is_living,
             ps.birth_date, ps.death_date, ps.parent_count
      FROM person_summary ps
      JOIN persons p ON p.id = ps.person_id AND p.deleted_at IS NULL AND p.unconfirmed = 0
      WHERE ps.parent_count < 2
      ORDER BY (ps.birth_date_sort IS NULL), ps.birth_date_sort ASC, ps.surname, ps.given_name
      LIMIT ${limit}
    `),
    db.all<{ n: number }>(sql`
      SELECT COUNT(*) AS n FROM person_summary ps
      JOIN persons p ON p.id = ps.person_id AND p.deleted_at IS NULL AND p.unconfirmed = 0
      WHERE ps.parent_count < 2
    `),
  ]);

  return {
    total: count[0]?.n ?? 0,
    people: rows.map((r) => ({
      id: r.id,
      givenName: r.given_name,
      surname: r.surname,
      sex: r.sex,
      isLiving: Boolean(r.is_living),
      birthDate: r.birth_date,
      deathDate: r.death_date,
      parentCount: r.parent_count,
    })),
  };
}

/**
 * Birth and death anniversaries from today through the next `days` days.
 * Keyed by the calendar day (`todayIso`), so the cache rolls over at midnight
 * UTC rather than serving yesterday's list.
 */
export async function getCachedUpcomingAnniversaries(
  dbFilename: string,
  todayIso: string,
  days = 14,
  limit = 6,
): Promise<Anniversary[]> {
  'use cache';
  cacheLife('dashboard');
  cacheTag('dashboard-overview', 'persons', 'tree-data');

  const window = upcomingMonthDays(new Date(`${todayIso}T00:00:00Z`), days);
  const monthDays = window.map((w) => w.monthDay);

  const db = await getFamilyDb(dbFilename);
  const rows = await db.all<{
    person_id: string; given_name: string; surname: string; sex: 'M' | 'F' | 'U';
    is_living: number; event_type: 'birth' | 'death'; date_original: string | null; date_sort: number;
  }>(sql`
    SELECT e.person_id, ps.given_name, ps.surname, ps.sex, ps.is_living,
           e.event_type, e.date_original, e.date_sort
    FROM events e
    JOIN person_summary ps ON ps.person_id = e.person_id
    JOIN persons p ON p.id = e.person_id AND p.deleted_at IS NULL AND p.unconfirmed = 0
    WHERE e.event_type IN ('birth', 'death')
      AND e.date_sort IS NOT NULL
      AND COALESCE(e.date_modifier, 'exact') = 'exact'
      AND (e.date_sort % 10000) IN (${sql.join(monthDays.map((d) => sql`${d}`), sql`, `)})
  `);

  const candidates: AnniversaryCandidate[] = rows.map((r) => ({
    personId: r.person_id,
    givenName: r.given_name,
    surname: r.surname,
    sex: r.sex,
    isLiving: Boolean(r.is_living),
    eventType: r.event_type,
    dateOriginal: r.date_original,
    dateSort: r.date_sort,
  }));
  return toAnniversaries(candidates, window, limit);
}

/**
 * The "Lives, by generation" chart and the span of birth years, derived from
 * the full tree once per tree change rather than on every dashboard visit.
 * Keyed by the current year so the living's bars roll over on 1 January.
 */
export async function getCachedLifeChart(
  dbFilename: string,
  nowYear: number,
): Promise<{ chart: LifeChart; birthSpan: { from: number; to: number } | null }> {
  'use cache';
  cacheLife('dashboard');
  cacheTag('dashboard-overview', 'persons', 'tree-data');

  const all = await getCachedTreeData(dbFilename);
  const data = { ...all, persons: all.persons.filter((p) => !p.unconfirmed) };
  let from = Infinity;
  let to = -Infinity;
  for (const p of data.persons) {
    const y = parseYear(p.birthDate)?.year;
    if (y == null) continue;
    if (y < from) from = y;
    if (y > to) to = y;
  }
  return {
    chart: buildLifeChart(data, nowYear),
    birthSpan: Number.isFinite(from) ? { from, to } : null,
  };
}

/**
 * How many birth dates carry a year, and how many of those lack a day and
 * month — the ones that can never show up on the anniversary calendar.
 */
export async function getCachedBirthDatePrecision(
  dbFilename: string,
): Promise<{ totalBirths: number; yearOnlyBirths: number }> {
  'use cache';
  cacheLife('dashboard');
  cacheTag('dashboard-overview', 'persons', 'tree-data');

  const db = await getFamilyDb(dbFilename);
  const rows = await db.all<{ birth_date: string }>(sql`
    SELECT ps.birth_date FROM person_summary ps
    JOIN persons p ON p.id = ps.person_id AND p.deleted_at IS NULL AND p.unconfirmed = 0
    WHERE ps.birth_date IS NOT NULL AND ps.birth_date != ''
  `);
  let totalBirths = 0;
  let yearOnlyBirths = 0;
  for (const r of rows) {
    if (!parseYear(r.birth_date)) continue;
    totalBirths++;
    if (!isDayPreciseDate(r.birth_date)) yearOnlyBirths++;
  }
  return { totalBirths, yearOnlyBirths };
}
