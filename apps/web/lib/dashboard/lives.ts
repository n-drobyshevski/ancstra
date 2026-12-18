import type { TreeData } from '@ancstra/shared';
import { dateQualifierOf } from '@ancstra/shared/date-fields';
import { buildFamilyIndex, computeGenerations } from '@/lib/tree/generations';

/**
 * Data for the dashboard's "Lives, by generation" chart: one bar per person
 * from birth to death (or to today for the living), grouped by generation.
 * Pure — the page feeds it the cached tree data.
 */

export interface LifeRow {
  id: string;
  givenName: string;
  surname: string;
  sex: 'M' | 'F' | 'U';
  isLiving: boolean;
  birth: number;
  /** Death year, or null when it is not recorded. */
  death: number | null;
  /** Where the bar stops: the death year, today for the living, null if unknown. */
  end: number | null;
  approximate: boolean;
}

export interface LifeGeneration {
  /** 0 = the earliest generation shown. */
  index: number;
  rows: LifeRow[];
  /** People in this generation not drawn, past the per-generation limit. */
  more: number;
}

export interface LifeChart {
  generations: LifeGeneration[];
  fromYear: number;
  toYear: number;
  nowYear: number;
  /** People with no birth year: they cannot be placed on the axis. */
  undated: number;
}

/** First 4-digit year in a free-text date; flags "ABT/EST/BEF…" as approximate. */
export function parseYear(raw: string | null | undefined): { year: number; approximate: boolean } | null {
  if (!raw) return null;
  const m = String(raw).match(/\d{4}/);
  if (!m) return null;
  return {
    year: Number(m[0]),
    approximate: dateQualifierOf(String(raw)) !== null,
  };
}

/**
 * Generation per person across the whole tree, counting down from the
 * earliest known generation of each connected group: partners share a row,
 * children sit one below. Unconnected people form their own group starting
 * at 0.
 */
export function generationIndex(data: TreeData): Map<string, number> {
  const out = new Map<string, number>();
  const index = buildFamilyIndex(data);
  for (const p of data.persons) {
    if (out.has(p.id)) continue;
    const component = computeGenerations(data, p.id, index);
    let min = Infinity;
    for (const g of component.values()) min = Math.min(min, g);
    for (const [id, g] of component) out.set(id, g - min);
  }
  return out;
}

export function buildLifeChart(data: TreeData, nowYear: number, perGeneration = 6): LifeChart {
  const gens = generationIndex(data);
  const byGen = new Map<number, LifeRow[]>();
  let undated = 0;
  let minBirth = Infinity;

  for (const p of data.persons) {
    const b = parseYear(p.birthDate);
    if (!b) { undated++; continue; }
    const d = parseYear(p.deathDate);
    const end = d ? d.year : p.isLiving ? nowYear : null;
    const row: LifeRow = {
      id: p.id,
      givenName: p.givenName,
      surname: p.surname,
      sex: p.sex,
      isLiving: p.isLiving,
      birth: b.year,
      death: d?.year ?? null,
      end: end != null && end >= b.year ? end : null,
      approximate: b.approximate || Boolean(d?.approximate),
    };
    const g = gens.get(p.id) ?? 0;
    (byGen.get(g) ?? byGen.set(g, []).get(g)!).push(row);
    minBirth = Math.min(minBirth, b.year);
  }

  const generations: LifeGeneration[] = [...byGen.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, rows], i) => {
      rows.sort((a, b) => a.birth - b.birth || a.surname.localeCompare(b.surname));
      return { index: i, rows: rows.slice(0, perGeneration), more: Math.max(0, rows.length - perGeneration) };
    });

  // Round the axis out to 20-year ticks, with room after "today" for labels.
  const fromYear = Number.isFinite(minBirth) ? Math.floor(minBirth / 20) * 20 : nowYear - 100;
  const toYear = Math.ceil((nowYear + 10) / 20) * 20;
  return { generations, fromYear, toYear, nowYear, undated };
}

/** Roman numeral for generation labels (I, II, … up to 39). */
export function roman(n: number): string {
  const table: [number, string][] = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of table) while (n >= v) { out += s; n -= v; }
  return out;
}
