/**
 * Who is in a tree group. Pure: the caller loads the rows and the places.
 *
 *  - kind 'manual': the include rows.
 *  - kind 'place': every person with a place (birth, death, residence,
 *    marriage, census… any event) containing `placeQuery`, plus the include
 *    rows, minus the exclude rows. Matching ignores case and diacritics and
 *    keeps Cyrillic letters intact (`normalizeName`: ё = е, й stays й).
 */
import { normalizeName } from '@ancstra/shared/name-normalize';
import type { TreeGroupKind, TreeGroupMemberMode } from '@ancstra/db';

export interface GroupDef {
  id: string;
  kind: TreeGroupKind;
  placeQuery: string | null;
}

export interface GroupMemberRow {
  groupId: string;
  personId: string;
  mode: TreeGroupMemberMode;
}

/** person id → every place string known for that person. */
export type PlacesByPerson = ReadonlyMap<string, readonly string[]>;

/** True when `place` contains `query` (both normalised). An empty query matches nothing. */
export function placeMatches(query: string | null | undefined, place: string | null | undefined): boolean {
  const q = normalizeName(query);
  if (!q) return false;
  return normalizeName(place).includes(q);
}

/** The people whose places contain `query`, in id order, and the distinct place strings that matched. */
export function matchPlaces(
  query: string | null | undefined,
  placesByPerson: PlacesByPerson,
): { personIds: string[]; places: string[] } {
  const q = normalizeName(query);
  if (!q) return { personIds: [], places: [] };
  const personIds: string[] = [];
  const places = new Set<string>();
  for (const [personId, list] of placesByPerson) {
    let hit = false;
    for (const place of list) {
      if (normalizeName(place).includes(q)) {
        hit = true;
        places.add(place);
      }
    }
    if (hit) personIds.push(personId);
  }
  return { personIds: personIds.sort(), places: [...places].sort() };
}

/** group id → sorted member ids. Every group in `groups` gets an entry. */
export function resolveGroupMembers(
  groups: readonly GroupDef[],
  memberRows: readonly GroupMemberRow[],
  placesByPerson: PlacesByPerson,
): Map<string, string[]> {
  const includes = new Map<string, Set<string>>();
  const excludes = new Map<string, Set<string>>();
  for (const row of memberRows) {
    const target = row.mode === 'exclude' ? excludes : includes;
    const set = target.get(row.groupId) ?? new Set<string>();
    set.add(row.personId);
    target.set(row.groupId, set);
  }

  const out = new Map<string, string[]>();
  for (const group of groups) {
    const members = new Set<string>(includes.get(group.id) ?? []);
    if (group.kind === 'place' && group.placeQuery) {
      for (const id of matchPlaces(group.placeQuery, placesByPerson).personIds) members.add(id);
      // Exclusions only mean something for place groups; a manual group is just its include rows.
      for (const id of excludes.get(group.id) ?? []) members.delete(id);
    }
    out.set(group.id, [...members].sort());
  }
  return out;
}
