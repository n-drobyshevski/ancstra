/**
 * Pure helpers for the dashboard's "this family tree" view. No DB, no React —
 * the cached queries in lib/cache/dashboard-overview.ts feed these.
 */

/** Only dates precise to the day can have an anniversary ("12 Mar 1890", "1890-03-12"). */
export function isDayPreciseDate(dateOriginal: string | null | undefined): boolean {
  if (!dateOriginal) return false;
  const s = dateOriginal.trim();
  return /^\d{1,2}\s+[A-Za-zА-Яа-яё.]{3,}\s+\d{4}$/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export interface MonthDayWindowEntry {
  /** MMDD as an integer, e.g. 317 for 17 March. */
  monthDay: number;
  /** Days from today: 0 = today. */
  offset: number;
  /** The calendar year this occurrence falls in (wraps past 31 Dec). */
  year: number;
}

/**
 * The next `days` calendar days starting today (UTC), as MMDD keys. 29 Feb is
 * included only when the window actually contains it.
 */
export function upcomingMonthDays(today: Date, days: number): MonthDayWindowEntry[] {
  const out: MonthDayWindowEntry[] = [];
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  for (let i = 0; i < days; i++) {
    const d = new Date(start + i * 86_400_000);
    out.push({ monthDay: (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), offset: i, year: d.getUTCFullYear() });
  }
  return out;
}

export interface AnniversaryCandidate {
  personId: string;
  givenName: string;
  surname: string;
  sex: 'M' | 'F' | 'U';
  isLiving: boolean;
  eventType: 'birth' | 'death';
  dateOriginal: string | null;
  /** YYYYMMDD */
  dateSort: number;
}

export interface Anniversary extends AnniversaryCandidate {
  offset: number;
  /** Whole years between the event and this occurrence. */
  years: number;
  eventYear: number;
}

/**
 * Turn raw candidates into dated anniversaries inside the window: drops
 * imprecise dates (a year-only "1890" is stored as 1 Jan and must not
 * pretend to be a birthday), drops events from the future, and orders by
 * closeness — today first — then births before deaths, then older first.
 */
export function toAnniversaries(
  candidates: AnniversaryCandidate[],
  window: MonthDayWindowEntry[],
  limit: number,
): Anniversary[] {
  const byMonthDay = new Map(window.map((w) => [w.monthDay, w]));
  const out: Anniversary[] = [];
  for (const c of candidates) {
    if (!isDayPreciseDate(c.dateOriginal)) continue;
    const w = byMonthDay.get(c.dateSort % 10000);
    if (!w) continue;
    const eventYear = Math.floor(c.dateSort / 10000);
    const years = w.year - eventYear;
    if (years <= 0) continue;
    out.push({ ...c, offset: w.offset, years, eventYear });
  }
  out.sort((a, b) =>
    a.offset - b.offset
    || (a.eventType === b.eventType ? 0 : a.eventType === 'birth' ? -1 : 1)
    || a.eventYear - b.eventYear,
  );
  return out.slice(0, limit);
}

/** Share as a whole percentage, safe for empty denominators. */
export function percent(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 100);
}
