/** What a pin's color can stand for. */
import type { TreeGroupColor } from '@ancstra/db/vocab';
import type { MapData, MapEvent } from './map-data';
import { EVENT_GROUPS, eventGroup } from './pins';
import { mainForm, surnameId } from './surnames';

export const COLOR_MODES = ['events', 'branch', 'group', 'surname'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

/**
 * The four classic lines, in the usual colors of paper genealogy: blue, green,
 * red and yellow for the father's father, father's mother, mother's father and
 * mother's mother.
 */
export const LINES = ['ff', 'fm', 'mf', 'mm'] as const;
export type Line = (typeof LINES)[number];

export interface ColorCategory {
  id: string;
  /** A CSS custom property from globals.css. */
  token: string;
  /** Events on the map, whatever the filters say. */
  count: number;
  /** A name that comes from the tree: a group, a surname, or the surname a line starts with. */
  name: string | null;
}

export interface Coloring {
  mode: ColorMode;
  /** In a fixed order, so a filter never repaints what stays. */
  categories: ColorCategory[];
  /** One or two ids; a couple can belong to two. */
  of: (event: MapEvent) => string[];
}

const HUES = ['--map-1', '--map-2', '--map-3', '--map-4'] as const;
const REST = '--map-rest';
export const REST_ID = 'rest';

export interface ColorGroup {
  id: string;
  name: string;
  color: TreeGroupColor;
  memberIds: string[];
}

/**
 * Who belongs to which line, seen from one person. A parent without known
 * parents stands for their whole side.
 */
export function branchLines(parents: MapData['parents'], rootId: string): { of: Map<string, Line | 'self'>; heads: Record<Line, string | null> } {
  const children = new Map<string, string[]>();
  for (const [child, pair] of Object.entries(parents)) {
    for (const parent of pair) if (parent) children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const of = new Map<string, Line | 'self'>();
  /** A person and all their descendants, as far as nobody has painted them yet. */
  const paintDown = (id: string, line: Line | 'self') => {
    const queue = [id];
    const seen = new Set(queue);
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (!of.has(next)) of.set(next, line);
      for (const child of children.get(next) ?? []) {
        if (!seen.has(child)) {
          seen.add(child);
          queue.push(child);
        }
      }
    }
  };
  const paintLine = (head: string, line: Line) => {
    const queue = [head];
    const seen = new Set(queue);
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      paintDown(next, line);
      for (const parent of parents[next] ?? []) {
        if (parent && !seen.has(parent)) {
          seen.add(parent);
          queue.push(parent);
        }
      }
    }
  };

  paintDown(rootId, 'self');
  const heads: Record<Line, string | null> = { ff: null, fm: null, mf: null, mm: null };
  const [father, mother] = parents[rootId] ?? [null, null];
  for (const [parent, own, other] of [[father, 'ff', 'fm'], [mother, 'mf', 'mm']] as const) {
    if (!parent) continue;
    const [grandfather, grandmother] = parents[parent] ?? [null, null];
    // The parent, their brothers and sisters go with the grandfather, whose name they have.
    if (grandfather) paintLine(grandfather, own);
    else paintDown(parent, own);
    if (grandmother) paintLine(grandmother, other);
    heads[own] = grandfather ?? parent;
    heads[other] = grandmother;
  }
  return { of, heads };
}

type Source = Pick<MapData, 'events' | 'people' | 'parents' | 'surnameSets'>;

/** Null while a branch has nobody to be seen from. */
export function buildColoring(
  mode: ColorMode,
  data: Source,
  { rootId, groups }: { rootId: string | null; groups: readonly ColorGroup[] },
): Coloring | null {
  let categories: Omit<ColorCategory, 'count'>[];
  let ofPerson: (id: string) => string;
  let of: Coloring['of'] = (e) => {
    const all = [...new Set(e.personIds.map(ofPerson))];
    // Someone who married in doesn't turn half of the wedding gray.
    const known = all.filter((id) => id !== REST_ID);
    return known.length > 0 ? known : all;
  };

  if (mode === 'events') {
    const hues: Record<string, string> = { birth: HUES[1], marriage: HUES[2], death: HUES[0], residence: HUES[3], other: REST };
    categories = EVENT_GROUPS.map((id) => ({ id, token: hues[id]!, name: null }));
    of = (e) => [eventGroup(e.type)];
  } else if (mode === 'branch') {
    if (!rootId) return null;
    const lines = branchLines(data.parents, rootId);
    ofPerson = (id) => lines.of.get(id) ?? REST_ID;
    const surnameOf = (id: string | null) => (id && data.people[id]?.surname) || null;
    categories = [
      { id: 'self', token: '--map-self', name: data.people[rootId]?.name ?? null },
      ...LINES.flatMap((id, i) => (lines.heads[id] ? [{ id, token: HUES[i]!, name: surnameOf(lines.heads[id]) }] : [])),
      { id: REST_ID, token: REST, name: null },
    ];
  } else if (mode === 'group') {
    const byPerson = new Map<string, string>();
    for (const g of groups) for (const id of g.memberIds) if (!byPerson.has(id)) byPerson.set(id, g.id);
    ofPerson = (id) => byPerson.get(id) ?? REST_ID;
    categories = [
      ...groups.map((g) => ({ id: g.id, token: `--group-${g.color}`, name: g.name })),
      { id: REST_ID, token: REST, name: null },
    ];
  } else {
    const spellings = new Map<string, Map<string, number>>();
    for (const e of data.events) {
      for (const id of e.personIds) {
        const surname = data.people[id]?.surname;
        if (!surname) continue;
        const one = surnameId(surname, data.surnameSets);
        const counts = spellings.get(one) ?? new Map<string, number>();
        counts.set(surname, (counts.get(surname) ?? 0) + 1);
        spellings.set(one, counts);
      }
    }
    const total = (counts: Map<string, number>) => [...counts.values()].reduce((a, b) => a + b, 0);
    const top = [...spellings].sort((a, b) => total(b[1]) - total(a[1]) || a[0].localeCompare(b[0])).slice(0, HUES.length);
    const shown = new Set(top.map(([one]) => one));
    ofPerson = (id) => {
      const one = surnameId(data.people[id]?.surname ?? '', data.surnameSets);
      return shown.has(one) ? one : REST_ID;
    };
    categories = [
      ...top.map(([id, counts], i) => {
        const forms = [...counts].sort((a, b) => b[1] - a[1]).map(([form]) => form);
        return { id, token: HUES[i]!, name: mainForm(forms) };
      }),
      { id: REST_ID, token: REST, name: null },
    ];
  }

  const counts = new Map<string, number>();
  for (const e of data.events) for (const id of of(e)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return {
    mode,
    of,
    categories: categories.flatMap((c) => (counts.has(c.id) ? [{ ...c, count: counts.get(c.id)! }] : [])),
  };
}

/** Each event counts once: a couple from two lines gives half to each. */
export function shares(events: readonly MapEvent[], coloring: Coloring, only: readonly string[] = []): number[] {
  const out = coloring.categories.map(() => 0);
  const index = new Map(coloring.categories.map((c, i) => [c.id, i]));
  for (const e of events) {
    const all = coloring.of(e);
    const ids = only.length > 0 ? all.filter((id) => only.includes(id)) : all;
    for (const id of ids) out[index.get(id)!]! += 1 / ids.length;
  }
  return out;
}

/** What pins and bars are made of: a color, solid or pale. Pale is for people not yet shown to belong to the family. */
export interface Part {
  token: string;
  pale: boolean;
}

const PLAIN = ['--primary'];
/** The colors in use, each once: two groups can share one. */
const paletteOf = (coloring: Coloring | null): string[] => (coloring ? [...new Set(coloring.categories.map((c) => c.token))] : PLAIN);

export const partsOf = (coloring: Coloring | null): Part[] =>
  paletteOf(coloring).flatMap((token) => [{ token, pale: false }, { token, pale: true }]);

/** How many events each of `partsOf` stands for. */
export function partShares(events: readonly MapEvent[], coloring: Coloring | null, only: readonly string[] = []): number[] {
  const palette = paletteOf(coloring);
  const out = palette.flatMap(() => [0, 0]);
  for (const pale of [false, true]) {
    const some = events.filter((e) => e.unconfirmed === pale);
    const counts = coloring ? shares(some, coloring, only) : [some.length];
    counts.forEach((n, i) => {
      out[2 * (coloring ? palette.indexOf(coloring.categories[i]!.token) : 0) + Number(pale)]! += n;
    });
  }
  return out;
}
