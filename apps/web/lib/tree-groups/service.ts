/**
 * Tree groups (background frames on the canvas): the one implementation behind
 * both the tRPC router (UI) and the MCP tools. Callers check permissions and
 * write the activity log; this module only reads and writes the family DB.
 *
 * Groups are a display layer: nothing here touches families or events, and one
 * thing touches persons. A hand-picked group called "Unconfirmed" or "Не
 * подтверждено" says the same as the mark on a person, so whoever joins it
 * gets the mark. Taking someone out of it doesn't confirm them. Callers must
 * announce a tree change when `marked` isn't empty.
 */
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import {
  TREE_GROUP_COLORS,
  TREE_GROUP_KINDS,
  isUnconfirmedGroupName,
  setUnconfirmed,
  withFamilyTransaction,
  type FamilyDatabase,
  type TreeGroupColor,
  type TreeGroupKind,
} from '@ancstra/db';
import { matchPlaces, resolveGroupMembers, type PlacesByPerson } from './resolve';

export const MAX_GROUP_NAME = 80;
export const MAX_PLACE_QUERY = 120;
export const MAX_PERSON_IDS = 500;

const name = z.string().trim().min(1, 'Name is required').max(MAX_GROUP_NAME, `Name is at most ${MAX_GROUP_NAME} characters`);
const colour = z.enum(TREE_GROUP_COLORS);
const placeQuery = z.string().trim().min(1, 'Place text is required').max(MAX_PLACE_QUERY);
const personIds = z.array(z.string().min(1)).max(MAX_PERSON_IDS);

/** `kind: 'place'` needs a place_query; `kind: 'manual'` must not have one. */
export const createGroupSchema = z
  .object({
    name,
    color: colour.default('sky'),
    kind: z.enum(TREE_GROUP_KINDS),
    placeQuery: placeQuery.nullish(),
    personIds: personIds.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'place' && !v.placeQuery) {
      ctx.addIssue({ code: 'custom', path: ['placeQuery'], message: 'A place group needs a place text' });
    }
    if (v.kind === 'manual' && v.placeQuery) {
      ctx.addIssue({ code: 'custom', path: ['placeQuery'], message: 'A manual group has no place text' });
    }
  });
export type CreateGroupInput = z.infer<typeof createGroupSchema>;

export const updateGroupPatchSchema = z.object({
  name: name.optional(),
  color: colour.optional(),
  kind: z.enum(TREE_GROUP_KINDS).optional(),
  placeQuery: placeQuery.nullable().optional(),
  visible: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
});
export type UpdateGroupPatch = z.infer<typeof updateGroupPatchSchema>;

export const setMembersSchema = z.object({
  add: personIds.optional(),
  remove: personIds.optional(),
});
export type SetMembersInput = z.infer<typeof setMembersSchema>;

export interface TreeGroupRecord {
  id: string;
  name: string;
  color: TreeGroupColor;
  kind: TreeGroupKind;
  placeQuery: string | null;
  visible: boolean;
  sortOrder: number;
  /** Resolved members (live people only), sorted. */
  memberIds: string[];
}

/** A group after a write, and who got the unconfirmed mark by being in it. */
export type SavedTreeGroup = TreeGroupRecord & { marked: string[] };

const marksMembers = (g: Pick<TreeGroupRecord, 'kind' | 'name'>) => g.kind === 'manual' && isUnconfirmedGroupName(g.name);

/** Expected failure with one or more user-facing messages. */
export class TreeGroupError extends Error {
  constructor(
    readonly kind: 'not_found' | 'invalid',
    readonly messages: string[],
  ) {
    super(messages.join('; '));
  }
}

interface GroupRow {
  id: string;
  name: string;
  color: string;
  kind: string;
  place_query: string | null;
  visible: number;
  sort_order: number;
}

// ── Reading ───────────────────────────────────────────────────────────────────

/** person id → every place text of that person's events (and of the families they are a partner in). */
export async function loadPlacesByPerson(db: FamilyDatabase): Promise<Map<string, string[]>> {
  const rows = await db.all<{ person_id: string; place: string }>(sql`
    SELECT e.person_id AS person_id, e.place_text AS place
      FROM events e JOIN persons p ON p.id = e.person_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL
     WHERE e.place_text IS NOT NULL AND TRIM(e.place_text) <> ''
    UNION
    SELECT f.partner1_id, e.place_text
      FROM events e JOIN families f ON f.id = e.family_id AND f.deleted_at IS NULL
      JOIN persons p ON p.id = f.partner1_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL
     WHERE e.place_text IS NOT NULL AND TRIM(e.place_text) <> ''
    UNION
    SELECT f.partner2_id, e.place_text
      FROM events e JOIN families f ON f.id = e.family_id AND f.deleted_at IS NULL
      JOIN persons p ON p.id = f.partner2_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL
     WHERE e.place_text IS NOT NULL AND TRIM(e.place_text) <> ''
    UNION
    SELECT s.person_id, s.birth_place
      FROM person_summary s JOIN persons p ON p.id = s.person_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL
     WHERE s.birth_place IS NOT NULL AND TRIM(s.birth_place) <> ''
    UNION
    SELECT s.person_id, s.death_place
      FROM person_summary s JOIN persons p ON p.id = s.person_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL
     WHERE s.death_place IS NOT NULL AND TRIM(s.death_place) <> ''`);
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const list = out.get(r.person_id);
    if (list) list.push(r.place);
    else out.set(r.person_id, [r.place]);
  }
  return out;
}

async function livePersonIds(db: FamilyDatabase, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.all<{ id: string }>(sql`
    SELECT id FROM persons WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);
  return new Set(rows.map((r) => r.id));
}

export async function listGroups(db: FamilyDatabase): Promise<TreeGroupRecord[]> {
  const groups = await db.all<GroupRow>(sql`SELECT * FROM tree_groups ORDER BY sort_order, created_at, id`);
  if (groups.length === 0) return [];
  const members = await db.all<{ group_id: string; person_id: string; mode: 'include' | 'exclude' }>(sql`
    SELECT m.group_id, m.person_id, m.mode FROM tree_group_members m
      JOIN persons p ON p.id = m.person_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL`);
  const needsPlaces = groups.some((g) => g.kind === 'place' && g.place_query);
  const places: PlacesByPerson = needsPlaces ? await loadPlacesByPerson(db) : new Map();
  const resolved = resolveGroupMembers(
    groups.map((g) => ({ id: g.id, kind: g.kind as TreeGroupKind, placeQuery: g.place_query })),
    members.map((m) => ({ groupId: m.group_id, personId: m.person_id, mode: m.mode })),
    places,
  );
  return groups.map((g) => toRecord(g, resolved.get(g.id) ?? []));
}

export async function getGroup(db: FamilyDatabase, id: string): Promise<TreeGroupRecord> {
  const found = (await listGroups(db)).find((g) => g.id === id);
  if (!found) throw new TreeGroupError('not_found', [`No tree group ${id}.`]);
  return found;
}

function toRecord(g: GroupRow, memberIds: string[]): TreeGroupRecord {
  return {
    id: g.id,
    name: g.name,
    color: g.color as TreeGroupColor,
    kind: g.kind as TreeGroupKind,
    placeQuery: g.place_query,
    visible: g.visible === 1,
    sortOrder: g.sort_order,
    memberIds,
  };
}

/** Distinct place strings in the tree with how many people have each (for autocomplete). */
export async function listPlaceOptions(db: FamilyDatabase, limit = 300): Promise<Array<{ place: string; count: number }>> {
  const byPlace = new Map<string, Set<string>>();
  for (const [personId, list] of await loadPlacesByPerson(db)) {
    for (const place of list) {
      const key = place.trim();
      const set = byPlace.get(key) ?? new Set<string>();
      set.add(personId);
      byPlace.set(key, set);
    }
  }
  return [...byPlace]
    .map(([place, set]) => ({ place, count: set.size }))
    .sort((a, b) => b.count - a.count || a.place.localeCompare(b.place))
    .slice(0, limit);
}

export interface PlacePreview {
  count: number;
  personIds: string[];
  /** Distinct place strings that matched, with the number of people having each. */
  places: Array<{ place: string; count: number }>;
}

/** What a place group with this query would contain (before include/exclude rows). */
export async function previewPlaceQuery(db: FamilyDatabase, query: string): Promise<PlacePreview> {
  const all = await loadPlacesByPerson(db);
  const { personIds, places } = matchPlaces(query, all);
  const matched = new Set(personIds);
  const counts = new Map<string, number>(places.map((p) => [p, 0]));
  for (const id of matched) {
    for (const p of new Set(all.get(id) ?? [])) if (counts.has(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return {
    count: personIds.length,
    personIds,
    places: [...counts].map(([place, count]) => ({ place, count })).sort((a, b) => b.count - a.count || a.place.localeCompare(b.place)),
  };
}

// ── Writing ───────────────────────────────────────────────────────────────────

async function assertPeopleExist(db: FamilyDatabase, ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids)];
  const live = await livePersonIds(db, unique);
  const missing = unique.filter((id) => !live.has(id));
  if (missing.length > 0) {
    throw new TreeGroupError('invalid', [`Unknown person id(s): ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? '…' : ''}`]);
  }
}

export async function createGroup(db: FamilyDatabase, input: CreateGroupInput, userId: string): Promise<SavedTreeGroup> {
  if (input.personIds?.length) await assertPeopleExist(db, input.personIds);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const marked = await withFamilyTransaction(db, async (tx) => {
    const [{ next }] = await tx.all<{ next: number }>(sql`SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM tree_groups`);
    await tx.run(sql`
      INSERT INTO tree_groups (id, name, color, kind, place_query, visible, sort_order, created_by, created_at, updated_at)
      VALUES (${id}, ${input.name}, ${input.color}, ${input.kind}, ${input.kind === 'place' ? (input.placeQuery ?? null) : null}, 1, ${next}, ${userId}, ${now}, ${now})`);
    for (const personId of new Set(input.personIds ?? [])) {
      await tx.run(sql`INSERT INTO tree_group_members (group_id, person_id, mode) VALUES (${id}, ${personId}, 'include')`);
    }
    return marksMembers(input) ? setUnconfirmed(tx, input.personIds ?? [], true, now) : [];
  });
  return { ...(await getGroup(db, id)), marked };
}

export async function updateGroup(db: FamilyDatabase, id: string, patch: UpdateGroupPatch): Promise<SavedTreeGroup> {
  const current = await getGroup(db, id);
  const kind = patch.kind ?? current.kind;
  const query = patch.placeQuery !== undefined ? patch.placeQuery : current.placeQuery;
  const problems: string[] = [];
  if (kind === 'place' && !query) problems.push('A place group needs a place text');
  if (problems.length > 0) throw new TreeGroupError('invalid', problems);
  const now = new Date().toISOString();
  return withFamilyTransaction(db, async (tx) => {
    await tx.run(sql`
      UPDATE tree_groups SET
        name = ${patch.name ?? current.name},
        color = ${patch.color ?? current.color},
        kind = ${kind},
        place_query = ${kind === 'place' ? query : null},
        visible = ${(patch.visible ?? current.visible) ? 1 : 0},
        sort_order = ${patch.sortOrder ?? current.sortOrder},
        updated_at = ${now}
      WHERE id = ${id}`);
    const group = await getGroup(tx, id);
    // Only when it starts to be such a group: hiding its frame marks nobody.
    const marked = marksMembers(group) && !marksMembers(current) ? await setUnconfirmed(tx, group.memberIds, true, now) : [];
    return { ...group, marked };
  });
}

export async function deleteGroup(db: FamilyDatabase, id: string): Promise<TreeGroupRecord> {
  const current = await getGroup(db, id);
  await withFamilyTransaction(db, async (tx) => {
    // Explicit: do not rely on foreign_keys being on for the cascade.
    await tx.run(sql`DELETE FROM tree_group_members WHERE group_id = ${id}`);
    await tx.run(sql`DELETE FROM tree_groups WHERE id = ${id}`);
  });
  return current;
}

/**
 * Add and/or remove people.
 * - add: an include row (replaces an exclude row).
 * - remove from a manual group: the include row goes.
 * - remove from a place group: the include row goes and, if the place text
 *   matches the person, an exclude row keeps them out.
 */
export async function setMembers(
  db: FamilyDatabase,
  id: string,
  input: SetMembersInput,
): Promise<{ group: TreeGroupRecord; added: number; removed: number; marked: string[] }> {
  const current = await getGroup(db, id);
  const add = [...new Set(input.add ?? [])];
  const remove = [...new Set(input.remove ?? [])];
  const both = add.filter((x) => remove.includes(x));
  if (both.length > 0) throw new TreeGroupError('invalid', [`The same person is in add and remove: ${both.slice(0, 5).join(', ')}`]);
  await assertPeopleExist(db, [...add, ...remove]);
  const matched = new Set<string>();
  if (current.kind === 'place' && current.placeQuery && remove.length > 0) {
    for (const pid of matchPlaces(current.placeQuery, await loadPlacesByPerson(db)).personIds) matched.add(pid);
  }
  let added = 0;
  let removed = 0;
  const before = new Set(current.memberIds);
  const marked = await withFamilyTransaction(db, async (tx) => {
    for (const pid of add) {
      await tx.run(sql`
        INSERT INTO tree_group_members (group_id, person_id, mode) VALUES (${id}, ${pid}, 'include')
        ON CONFLICT (group_id, person_id) DO UPDATE SET mode = 'include'`);
      if (!before.has(pid)) added++;
    }
    for (const pid of remove) {
      if (current.kind === 'place' && matched.has(pid)) {
        await tx.run(sql`
          INSERT INTO tree_group_members (group_id, person_id, mode) VALUES (${id}, ${pid}, 'exclude')
          ON CONFLICT (group_id, person_id) DO UPDATE SET mode = 'exclude'`);
      } else {
        await tx.run(sql`DELETE FROM tree_group_members WHERE group_id = ${id} AND person_id = ${pid}`);
      }
      if (before.has(pid)) removed++;
    }
    return marksMembers(current) ? setUnconfirmed(tx, add, true) : [];
  });
  return { group: await getGroup(db, id), added, removed, marked };
}
