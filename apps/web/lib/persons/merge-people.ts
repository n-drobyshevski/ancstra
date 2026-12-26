/**
 * Merge two people (`merge_people`): everything that refers to the merged-away
 * person moves to the kept person, and the merged-away person is soft-deleted.
 * Nothing is deleted for good: every changed or removed row goes into a change
 * batch (kind `merge`) with its prior state, so `undo_batch` can restore it.
 *
 * The code has two halves. `planMerge` only reads: it decides, row by row, what
 * moves and what is a duplicate, and returns the preview (with a hash) and a
 * plan. `applyMerge` takes a plan and writes it, in one transaction, after
 * recording the prior rows.
 *
 * ── Per-table rules ────────────────────────────────────────────────────────
 * `merge` = the person being merged away, `keep` = the person that stays.
 * "repoint" sets the reference to `keep`. "dedupe" drops the row of `merge`
 * when `keep` already has an equivalent row (the dropped row is stored in the
 * batch and put back by undo); rows that pointed at a dropped row are
 * repointed to the surviving one first (the foreign keys cascade otherwise).
 *
 *  table.column                          rule
 *  person_names.person_id                repoint; the merged person's primary name becomes an
 *                                        alternate (is_primary 0); dedupe an identical name
 *                                        (type, prefix, given, surname, suffix) and repoint
 *                                        source_citations.person_name_id to the survivor.
 *                                        The field decision may swap which name is primary.
 *  families.partner1_id / partner2_id    repoint. Spouses of each other are refused, so a
 *                                        family never gets the same partner twice.
 *  children.person_id                    repoint; dedupe when keep is already a child of that
 *                                        family (UNIQUE family_id+person_id); repoint
 *                                        relationship_justifications.child_link_id to the survivor.
 *  events.person_id                      repoint; the first birth and the first death event of
 *                                        both people are one event (the merge row is dropped, its
 *                                        date/place go through the field decisions, its citations
 *                                        move); other events dedupe only when identical
 *                                        (type, date, place, description, modifier).
 *  source_citations.person_id            repoint (also event_id / person_name_id, see above).
 *  biographies.person_id                 repoint; dedupe on UNIQUE (person, tone, length, focus).
 *  historical_context.person_id          repoint; dedupe on UNIQUE (person): keep's survives.
 *  research_item_persons.person_id       repoint; dedupe on the primary key (item, person).
 *  tree_group_members.person_id          repoint; dedupe on the primary key (group, person): keep's row wins.
 *                                        When the result is confirmed, neither row in a group called
 *                                        "Unconfirmed" stays: such a group follows the mark.
 *  media_persons.person_id               repoint; dedupe on the primary key (photo, person): keep's row wins.
 *                                        When keep has photos, the merged person's portrait becomes
 *                                        an ordinary photo, so keep's picture does not change.
 *  research_facts.person_id              repoint.
 *  research_canvas_positions.person_id   repoint; dedupe on UNIQUE (person, node_type, node_id).
 *  match_candidates.person_id            repoint; dedupe on UNIQUE (person, source_system, external_id).
 *  factsheets.promoted_person_id         repoint.
 *  research_threads.seed_person_id       repoint.
 *  research_thread_events.person_id      repoint.
 *  search_attempts.person_id             repoint.
 *  pending_contributions.entity_id       repoint where entity_type = 'person' (soft reference).
 *  ancestor_paths, person_summary        derived: rebuilt after the merge (closure table in full,
 *                                        summaries of keep and everyone related to it).
 *  persons                               keep: sex / is_living / notes per the decisions, version
 *                                        and updated_at bumped. merge: soft-deleted (deleted_at).
 *
 * Not touched on purpose, because they are history and not references to a live
 * record: change_batch_items.row_id, mcp_idempotency responses, the central
 * activity feed, research_thread_events.payload_json text.
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { unconfirmedGroupIds, type FamilyDatabase } from '@ancstra/db';
import { livingColumns, parseDateToSort, statedLiving, type LivingSource } from '@ancstra/shared';
import { canonicalJson } from '@/lib/mcp/idempotency';
import { readRowsJson } from '@/lib/changes/restore-rows';

// ── The rule table (also read by the schema-coverage test) ─────────────────────

export interface MergeRule {
  /** Short, human-readable rule; see the header comment. */
  rule: string;
}

/** Every column that refers to `persons.id` and is rewritten by a merge. Key: `table.column`. */
export const MERGE_RULES: Record<string, MergeRule> = {
  'person_names.person_id': { rule: 'repoint; primary becomes alternate; dedupe identical name' },
  'families.partner1_id': { rule: 'repoint' },
  'families.partner2_id': { rule: 'repoint' },
  'children.person_id': { rule: 'repoint; dedupe same family' },
  'events.person_id': { rule: 'repoint; one birth and one death event; dedupe identical' },
  'source_citations.person_id': { rule: 'repoint' },
  'biographies.person_id': { rule: 'repoint; dedupe tone/length/focus' },
  'historical_context.person_id': { rule: 'repoint; dedupe (one per person)' },
  'research_item_persons.person_id': { rule: 'repoint; dedupe research item' },
  'tree_group_members.person_id': { rule: 'repoint; dedupe group' },
  'media_persons.person_id': { rule: 'repoint; dedupe photo; one portrait' },
  'research_facts.person_id': { rule: 'repoint' },
  'research_canvas_positions.person_id': { rule: 'repoint; dedupe node' },
  'match_candidates.person_id': { rule: 'repoint; dedupe source system + external id' },
  'factsheets.promoted_person_id': { rule: 'repoint' },
  'research_threads.seed_person_id': { rule: 'repoint' },
  'research_thread_events.person_id': { rule: 'repoint' },
  'search_attempts.person_id': { rule: 'repoint' },
  // soft reference, no foreign key: only rows with entity_type = 'person'
  'pending_contributions.entity_id': { rule: 'repoint where entity_type = person' },
};

/** Foreign keys to `persons` on derived tables: rebuilt after a merge, not rewritten. */
export const MERGE_DERIVED = ['ancestor_paths.ancestor_id', 'ancestor_paths.descendant_id', 'person_summary.person_id'] as const;

/**
 * Columns whose name looks like a person reference but are not one (user ids,
 * non-person node ids). The coverage test uses this to tell them apart from a
 * forgotten soft reference.
 */
export const MERGE_NOT_PERSON_REFERENCES = [
  'research_canvas_positions.node_id',
  'research_thread_events.actor_id',
  'mcp_idempotency.user_id',
] as const;

export const MERGE_FIELDS = ['given_name', 'surname', 'sex', 'is_living', 'notes', 'birth_date', 'birth_place', 'death_date', 'death_place'] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export interface MergeDecision { field: MergeField; keep: 'keep' | 'merge' }

type Row = Record<string, unknown>;
type Cell = string | number | null;

// ── Reading the two people ────────────────────────────────────────────────────

interface PersonSide {
  person: Row;
  /** Primary name row, if any. */
  primary: Row | null;
  names: Row[];
  birth: Row | null;
  death: Row | null;
  values: Record<MergeField, string | null>;
}

const blank = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t === '' ? null : t;
};

async function loadSide(tx: FamilyDatabase, id: string): Promise<PersonSide | null> {
  const [person] = await readRowsJson(tx, 'persons', sql`id = ${id}`);
  if (!person) return null;
  const names = (await readRowsJson(tx, 'person_names', sql`person_id = ${id}`)).sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
  const primary = names.find((n) => Number(n.is_primary) === 1) ?? null;
  const first = async (type: string) =>
    (await tx.all<Row>(sql`SELECT * FROM events WHERE person_id = ${id} AND event_type = ${type} ORDER BY rowid LIMIT 1`))[0] ?? null;
  const birth = await first('birth');
  const death = await first('death');
  const stated = statedLiving({ isLiving: Boolean(Number(person.is_living)), livingSource: person.living_source as LivingSource | null });
  return {
    person, primary, names, birth, death,
    values: {
      given_name: blank(primary?.given_name),
      surname: blank(primary?.surname),
      sex: person.sex === 'U' ? null : blank(person.sex),
      // Only what somebody said: otherwise the merged dates and relatives decide.
      is_living: stated === null ? null : String(Number(stated)),
      notes: blank(person.notes),
      birth_date: blank(birth?.date_original),
      birth_place: blank(birth?.place_text),
      death_date: blank(death?.date_original),
      death_place: blank(death?.place_text),
    },
  };
}

// ── The plan ──────────────────────────────────────────────────────────────────

/** Join tables keyed by (other id, person id): the key is the other id, the person is fixed. */
export const MERGE_COMPOSITE_KEYS: Record<string, string> = { research_item_persons: 'research_item_id', tree_group_members: 'group_id', media_persons: 'media_id' };
const COMPOSITE_KEYS = MERGE_COMPOSITE_KEYS;
const isComposite = (table: string) => table in COMPOSITE_KEYS;
/** Tables whose rows are keyed by the row id, except the composite join tables above. */
const keyCol = (table: string) => COMPOSITE_KEYS[table] ?? 'id';

export class MergePlan {
  /** table → key → columns to set (merged across rules). */
  readonly updates = new Map<string, Map<string, Record<string, Cell>>>();
  /** table → keys of rows removed as duplicates. */
  readonly drops = new Map<string, Set<string>>();
  /** `table.column` → counts, for the preview. */
  readonly moves = new Map<string, { repointed: number; deduped: number }>();

  set(table: string, key: string, cols: Record<string, Cell>) {
    const t = this.updates.get(table) ?? new Map();
    t.set(key, { ...(t.get(key) ?? {}), ...cols });
    this.updates.set(table, t);
  }
  drop(table: string, key: string) {
    const d = this.drops.get(table) ?? new Set();
    d.add(key);
    this.drops.set(table, d);
  }
  count(rule: string, kind: 'repointed' | 'deduped', n = 1) {
    const c = this.moves.get(rule) ?? { repointed: 0, deduped: 0 };
    c[kind] += n;
    this.moves.set(rule, c);
  }
}

const norm = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim().toLowerCase());

export interface MergePreview {
  keepId: string;
  mergeId: string;
  keepVersion: number;
  mergeVersion: number;
  keepLiving: boolean;
  mergeLiving: boolean;
  /** Both sides have a different value: the caller decides. Values are unmasked here. */
  differing: Array<{ field: MergeField; keep: string | null; merge: string | null }>;
  /** Only the merged person has a value: it is filled in on the kept person, without a decision. */
  fills: MergeField[];
  moves: Array<{ table: string; column: string; repointed: number; deduped: number }>;
  blockers: string[];
  warnings: string[];
}

export interface MergeAnalysis {
  preview: MergePreview;
  plan: MergePlan;
  keep: PersonSide;
  merge: PersonSide;
  /** Value of each field after the merge, given decisions (differing fields without a decision use the kept person's). */
  result: (decisions: ReadonlyMap<MergeField, 'keep' | 'merge'>) => Record<MergeField, string | null>;
}

export class MergeInputError extends Error {}

async function blockersFor(tx: FamilyDatabase, keepId: string, mergeId: string, keep: PersonSide, merge: PersonSide): Promise<string[]> {
  const blockers: string[] = [];
  if (keep.person.deleted_at) blockers.push(`Person ${keepId} is already deleted.`);
  if (merge.person.deleted_at) blockers.push(`Person ${mergeId} is already deleted.`);
  const direct = async (parent: string, child: string) =>
    (await tx.all<{ n: number }>(sql`
      SELECT COUNT(*) AS n FROM families f JOIN children c ON c.family_id = f.id
      WHERE f.deleted_at IS NULL AND (f.partner1_id = ${parent} OR f.partner2_id = ${parent}) AND c.person_id = ${child}`))[0].n > 0;
  const path = async (a: string, d: string) =>
    (await tx.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM ancestor_paths WHERE ancestor_id = ${a} AND descendant_id = ${d} AND depth > 0`))[0].n > 0;
  if ((await direct(keepId, mergeId)) || (await path(keepId, mergeId))) blockers.push(`${keepId} is an ancestor of ${mergeId}: a person cannot be merged with their own ancestor or descendant.`);
  if ((await direct(mergeId, keepId)) || (await path(mergeId, keepId))) blockers.push(`${mergeId} is an ancestor of ${keepId}: a person cannot be merged with their own ancestor or descendant.`);
  const spouses = await tx.all<{ id: string }>(sql`
    SELECT id FROM families WHERE deleted_at IS NULL
      AND ((partner1_id = ${keepId} AND partner2_id = ${mergeId}) OR (partner1_id = ${mergeId} AND partner2_id = ${keepId}))`);
  if (spouses.length > 0) blockers.push(`${keepId} and ${mergeId} are partners in family ${spouses[0].id}: spouses are not merged.`);
  // A merge also fails to be a tree when a relative of one is a descendant of the other.
  const cycle = async (a: string, b: string) =>
    (await tx.all<{ n: number }>(sql`
      SELECT COUNT(*) AS n FROM ancestor_paths up JOIN ancestor_paths down ON up.ancestor_id = down.descendant_id
      WHERE up.descendant_id = ${a} AND up.depth > 0 AND down.ancestor_id = ${b} AND down.depth > 0`))[0].n > 0;
  if ((await cycle(mergeId, keepId)) || (await cycle(keepId, mergeId))) blockers.push('Merging would make someone their own ancestor (an ancestor of one is a descendant of the other).');
  return blockers;
}

/** Read-only: what a merge of `mergeId` into `keepId` would do. Throws `MergeInputError` for unknown people. */
export async function planMerge(tx: FamilyDatabase, keepId: string, mergeId: string): Promise<MergeAnalysis> {
  if (keepId === mergeId) throw new MergeInputError('keep_id and merge_id are the same person.');
  const keep = await loadSide(tx, keepId);
  const merge = await loadSide(tx, mergeId);
  if (!keep) throw new MergeInputError(`No person ${keepId}.`);
  if (!merge) throw new MergeInputError(`No person ${mergeId}.`);
  // Merging would tie the family to someone it was told to leave out.
  if (Boolean(keep.person.ruled_out_at) !== Boolean(merge.person.ruled_out_at)) {
    throw new MergeInputError(`${keep.person.ruled_out_at ? keepId : mergeId} is marked as not ours. If they are the same person after all, the user first brings them back in the app: tree, Unconfirmed tab, "Not ours".`);
  }

  const plan = new MergePlan();
  const warnings: string[] = [];
  const blockers = await blockersFor(tx, keepId, mergeId, keep, merge);

  // Fields.
  const differing: MergePreview['differing'] = [];
  const fills: MergeField[] = [];
  for (const f of MERGE_FIELDS) {
    const k = keep.values[f];
    const m = merge.values[f];
    const shown = (v: string) => (f === 'is_living' ? (v === '1' ? 'living' : 'not living') : v);
    if (k !== null && m !== null && k !== m) differing.push({ field: f, keep: shown(k), merge: shown(m) });
    else if (k === null && m !== null) fills.push(f);
  }

  // person_names
  const nameKey = (n: Row) => [n.name_type, n.prefix, n.given_name, n.surname, n.suffix].map(norm).join('|');
  const keepNameByKey = new Map(keep.names.map((n) => [nameKey(n), n]));
  for (const m of merge.names) {
    const twin = keepNameByKey.get(nameKey(m));
    if (twin) {
      plan.drop('person_names', String(m.id));
      await retarget(tx, plan, 'source_citations', 'person_name_id', String(m.id), String(twin.id));
      plan.count('person_names.person_id', 'deduped');
    } else {
      const makeAlternate = keep.primary !== null;
      plan.set('person_names', String(m.id), { person_id: keepId, ...(makeAlternate ? { is_primary: 0 } : {}) });
      plan.count('person_names.person_id', 'repointed');
    }
  }

  // children
  const keepChildByFamily = new Map((await tx.all<{ family_id: string; id: string }>(sql`SELECT family_id, id FROM children WHERE person_id = ${keepId}`)).map((c) => [c.family_id, c.id]));
  let otherParents = 0;
  for (const c of await tx.all<Row>(sql`SELECT * FROM children WHERE person_id = ${mergeId}`)) {
    if (keepChildByFamily.has(String(c.family_id))) {
      plan.drop('children', String(c.id));
      await retarget(tx, plan, 'relationship_justifications', 'child_link_id', String(c.id), keepChildByFamily.get(String(c.family_id))!);
      plan.count('children.person_id', 'deduped');
    } else {
      plan.set('children', String(c.id), { person_id: keepId });
      plan.count('children.person_id', 'repointed');
      otherParents++;
    }
  }

  // families
  for (const col of ['partner1_id', 'partner2_id'] as const) {
    const rows = await tx.all<{ id: string }>(sql`SELECT id FROM families WHERE ${sql.raw(col)} = ${mergeId}`);
    for (const r of rows) plan.set('families', r.id, { [col]: keepId });
    if (rows.length) plan.count(`families.${col}`, 'repointed', rows.length);
  }
  // Two families with the same two partners after the merge is allowed but worth saying.
  const pairs = await tx.all<{ other: string | null; n: number }>(sql`
    SELECT CASE WHEN partner1_id IN (${keepId}, ${mergeId}) THEN partner2_id ELSE partner1_id END AS other, COUNT(*) AS n
    FROM families WHERE deleted_at IS NULL AND (partner1_id IN (${keepId}, ${mergeId}) OR partner2_id IN (${keepId}, ${mergeId}))
    GROUP BY other HAVING other IS NOT NULL AND COUNT(*) > 1`);
  if (pairs.length > 0) warnings.push(`After the merge ${pairs.length} partner(s) will be in more than one family with the kept person (e.g. with ${pairs[0].other}); the families are not merged.`);
  if (otherParents > 0 && keepChildByFamily.size > 0) warnings.push('The merged person is a child in a family the kept person is not a child of: the kept person will have both sets of parents.');

  // events
  const keepEvents = await tx.all<Row>(sql`SELECT * FROM events WHERE person_id = ${keepId} ORDER BY rowid`);
  const eventKey = (e: Row) => [e.event_type, e.date_original, e.place_text, e.description, e.date_modifier].map(norm).join('|');
  const keepEventByKey = new Map(keepEvents.map((e) => [eventKey(e), e]));
  for (const m of await tx.all<Row>(sql`SELECT * FROM events WHERE person_id = ${mergeId} ORDER BY rowid`)) {
    const single = (m.event_type === 'birth' && keep.birth && merge.birth?.id === m.id) ? keep.birth
      : (m.event_type === 'death' && keep.death && merge.death?.id === m.id) ? keep.death : null;
    const twin = single ?? keepEventByKey.get(eventKey(m)) ?? null;
    if (twin) {
      plan.drop('events', String(m.id));
      await retarget(tx, plan, 'source_citations', 'event_id', String(m.id), String(twin.id));
      plan.count('events.person_id', 'deduped');
    } else {
      plan.set('events', String(m.id), { person_id: keepId });
      plan.count('events.person_id', 'repointed');
    }
  }

  // Plain repoints and unique-key dedupes.
  const simple = async (table: string, col: string, extraWhere = sql``) => {
    const rows = await tx.all<{ id: string }>(sql`SELECT id FROM ${sql.raw(table)} WHERE ${sql.raw(col)} = ${mergeId} ${extraWhere}`);
    for (const r of rows) plan.set(table, r.id, { [col]: keepId });
    if (rows.length) plan.count(`${table}.${col}`, 'repointed', rows.length);
  };
  const deduped = async (table: string, col: string, keyOf: (r: Row) => string, whenKeepHasRows: Record<string, Cell> = {}, never: readonly string[] = []) => {
    const mine = new Set((await readRowsJson(tx, table, sql`${sql.raw(col)} = ${keepId}`)).map(keyOf));
    for (const r of await readRowsJson(tx, table, sql`${sql.raw(col)} = ${mergeId}`)) {
      const key = String(r[keyCol(table)]);
      if (mine.has(keyOf(r)) || never.includes(key)) { plan.drop(table, key); plan.count(`${table}.${col}`, 'deduped'); }
      else { plan.set(table, key, { [col]: keepId, ...(mine.size > 0 ? whenKeepHasRows : {}) }); plan.count(`${table}.${col}`, 'repointed'); }
    }
  };
  await simple('source_citations', 'person_id');
  await deduped('biographies', 'person_id', (r) => [r.tone, r.length, r.focus].join('|'));
  await deduped('historical_context', 'person_id', () => 'one');
  await deduped('research_item_persons', 'person_id', (r) => String(r.research_item_id));
  // Found to be the same person as someone confirmed, they are confirmed too.
  const unconfirmed = Boolean(keep.person.unconfirmed) && Boolean(merge.person.unconfirmed);
  await deduped('tree_group_members', 'person_id', (r) => String(r.group_id), {}, unconfirmed ? [] : await unconfirmedGroupIds(tx));
  await deduped('media_persons', 'person_id', (r) => String(r.media_id), { is_portrait: 0 });
  await simple('research_facts', 'person_id');
  await deduped('research_canvas_positions', 'person_id', (r) => [r.node_type, r.node_id].join('|'));
  await deduped('match_candidates', 'person_id', (r) => [r.source_system, r.external_id].join('|'));
  await simple('factsheets', 'promoted_person_id');
  await simple('research_threads', 'seed_person_id');
  await simple('research_thread_events', 'person_id');
  await simple('search_attempts', 'person_id');
  await simple('pending_contributions', 'entity_id', sql`AND entity_type = 'person'`);

  if (Boolean(keep.person.unconfirmed) !== Boolean(merge.person.unconfirmed)) {
    warnings.push(`${keep.person.unconfirmed ? keepId : mergeId} is unconfirmed and the other is not: the merged person will be confirmed. If nobody has shown yet that they belong to this family, set unconfirmed: true on both with update_person first.`);
  }

  const preview: MergePreview = {
    keepId, mergeId,
    keepVersion: Number(keep.person.version), mergeVersion: Number(merge.person.version),
    keepLiving: Boolean(Number(keep.person.is_living)), mergeLiving: Boolean(Number(merge.person.is_living)),
    differing, fills,
    moves: [...plan.moves.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => {
      const [table, column] = k.split('.');
      return { table, column, ...v };
    }),
    blockers, warnings,
  };

  const result = (decisions: ReadonlyMap<MergeField, 'keep' | 'merge'>) => {
    const out = {} as Record<MergeField, string | null>;
    for (const f of MERGE_FIELDS) {
      const k = keep.values[f]; const m = merge.values[f];
      if (k !== null && m !== null && k !== m) out[f] = decisions.get(f) === 'merge' ? m : k;
      else out[f] = k ?? m;
    }
    return out;
  };
  return { preview, plan, keep, merge, result };
}

/** Rows of `table` whose `column` is `from` now point at `to` (a surviving duplicate). */
async function retarget(tx: FamilyDatabase, plan: MergePlan, table: string, column: string, from: string, to: string) {
  const rows = await tx.all<{ id: string }>(sql`SELECT id FROM ${sql.raw(table)} WHERE ${sql.raw(column)} = ${from}`);
  for (const r of rows) plan.set(table, r.id, { [column]: to });
}

/** sha-256 over both people's ids and versions and the whole preview content. */
export function previewHash(familyId: string, preview: MergePreview): string {
  return createHash('sha256').update(canonicalJson({ familyId, preview })).digest('hex');
}

// ── Writing ───────────────────────────────────────────────────────────────────

export interface AppliedMerge {
  /** Items for the change batch. */
  items: Array<{ tableName: string; rowId: string; action: 'updated' | 'deleted'; beforeJson: string }>;
  repointed: number;
  deduped: number;
}

const inJson = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

async function snapshot(tx: FamilyDatabase, table: string, keys: readonly string[], mergeId: string): Promise<Row[]> {
  if (keys.length === 0) return [];
  if (isComposite(table)) {
    return readRowsJson(tx, table, sql`person_id = ${mergeId} AND ${sql.raw(keyCol(table))} IN ${inJson(keys)}`);
  }
  return readRowsJson(tx, table, sql`id IN ${inJson(keys)}`);
}

/**
 * Write the plan. `decisions` must cover every differing field. The caller
 * records `items` in a batch (`recordItems`) in the same transaction; this
 * function snapshots first, then writes, so that the stored rows are the old ones.
 */
export async function applyMerge(
  tx: FamilyDatabase,
  analysis: MergeAnalysis,
  decisions: ReadonlyMap<MergeField, 'keep' | 'merge'>,
  now: string,
): Promise<AppliedMerge> {
  const { plan, keep, merge, preview } = analysis;
  const { keepId, mergeId } = preview;
  const final = analysis.result(decisions);

  // 1. Field results onto the kept person, as plan entries.
  const sexOut = final.sex ?? 'U';
  const living = livingColumns(final.is_living === null ? null : final.is_living === '1');
  // Names: swap which one is primary, or edit the kept primary in place.
  if (keep.primary) {
    const wantGiven = final.given_name ?? ''; const wantSurname = final.surname ?? '';
    const curGiven = String(keep.primary.given_name); const curSurname = String(keep.primary.surname);
    if (wantGiven !== curGiven || wantSurname !== curSurname) {
      const candidate = [...keep.names, ...merge.names].find((n) => String(n.given_name) === wantGiven && String(n.surname) === wantSurname && n.id !== keep.primary!.id);
      const dropped = plan.drops.get('person_names');
      if (candidate && !dropped?.has(String(candidate.id))) {
        plan.set('person_names', String(keep.primary.id), { is_primary: 0 });
        plan.set('person_names', String(candidate.id), { is_primary: 1 });
      } else {
        plan.set('person_names', String(keep.primary.id), { given_name: wantGiven, surname: wantSurname });
      }
    }
  }
  // Events: first birth / death of the kept person get the result values.
  for (const type of ['birth', 'death'] as const) {
    const k = type === 'birth' ? keep.birth : keep.death;
    const m = type === 'birth' ? merge.birth : merge.death;
    if (!k || !m) continue; // one side has none: the other's row is simply kept (repointed)
    const want = { date: final[`${type}_date`], place: final[`${type}_place`] };
    const cols: Record<string, Cell> = {};
    if (want.date !== blank(k.date_original)) { cols.date_original = String(m.date_original); cols.date_sort = (m.date_sort as number | null) ?? (want.date ? parseDateToSort(want.date) : null); cols.date_modifier = (m.date_modifier as string | null) ?? null; cols.date_end_sort = (m.date_end_sort as number | null) ?? null; }
    if (want.place !== blank(k.place_text)) cols.place_text = m.place_text as string | null;
    if (Object.keys(cols).length > 0) plan.set('events', String(k.id), { ...cols, updated_at: now });
  }

  // 2. Snapshot every row the plan touches (and the two persons), before writing.
  const items: AppliedMerge['items'] = [];
  const tables = new Set([...plan.updates.keys(), ...plan.drops.keys()]);
  for (const table of tables) {
    const keys = new Set([...(plan.updates.get(table)?.keys() ?? []), ...(plan.drops.get(table) ?? [])]);
    const dropped = plan.drops.get(table) ?? new Set<string>();
    for (const r of await snapshot(tx, table, [...keys], mergeId)) {
      const key = String(r[keyCol(table)]);
      const isDrop = dropped.has(key);
      const rowId = isComposite(table) ? `${key}|${isDrop ? mergeId : keepId}` : key;
      items.push({ tableName: table, rowId, action: isDrop ? 'deleted' : 'updated', beforeJson: JSON.stringify(r) });
    }
  }
  const unconfirmed = Boolean(keep.person.unconfirmed) && Boolean(merge.person.unconfirmed);
  const leaves = unconfirmed ? [] : await readRowsJson(tx, 'tree_group_members', sql`person_id = ${keepId} AND group_id IN ${inJson(await unconfirmedGroupIds(tx))}`);
  for (const r of leaves) items.push({ tableName: 'tree_group_members', rowId: `${String(r.group_id)}|${keepId}`, action: 'deleted', beforeJson: JSON.stringify(r) });
  items.push({ tableName: 'persons', rowId: keepId, action: 'updated', beforeJson: JSON.stringify(keep.person) });
  items.push({ tableName: 'persons', rowId: mergeId, action: 'deleted', beforeJson: JSON.stringify(merge.person) });

  // 3. Write: updates (including retargets) first, then the duplicates, then the persons.
  for (const [table, byKey] of plan.updates) {
    const groups = new Map<string, { cols: Record<string, Cell>; keys: string[] }>();
    for (const [key, cols] of byKey) {
      if (plan.drops.get(table)?.has(key)) continue;
      const g = groups.get(canonicalJson(cols)) ?? { cols, keys: [] };
      g.keys.push(key);
      groups.set(canonicalJson(cols), g);
    }
    for (const { cols, keys } of groups.values()) {
      const set = sql.join(Object.entries(cols).map(([c, v]) => sql`${sql.raw(`"${c}"`)} = ${v}`), sql`, `);
      if (isComposite(table)) {
        await tx.run(sql`UPDATE ${sql.raw(table)} SET ${set} WHERE person_id = ${mergeId} AND ${sql.raw(keyCol(table))} IN ${inJson(keys)}`);
      } else {
        await tx.run(sql`UPDATE ${sql.raw(table)} SET ${set} WHERE id IN ${inJson(keys)}`);
      }
    }
  }
  for (const [table, keys] of plan.drops) {
    if (isComposite(table)) {
      await tx.run(sql`DELETE FROM ${sql.raw(table)} WHERE person_id = ${mergeId} AND ${sql.raw(keyCol(table))} IN ${inJson([...keys])}`);
    } else {
      await tx.run(sql`DELETE FROM ${sql.raw(table)} WHERE id IN ${inJson([...keys])}`);
    }
  }
  if (leaves.length > 0) {
    await tx.run(sql`DELETE FROM tree_group_members WHERE person_id = ${keepId} AND group_id IN ${inJson(leaves.map((r) => String(r.group_id)))}`);
  }
  await tx.run(sql`
    UPDATE persons SET sex = ${sexOut}, is_living = ${Number(living.isLiving)}, living_source = ${living.livingSource}, notes = ${final.notes}, unconfirmed = ${Number(unconfirmed)}, version = version + 1, updated_at = ${now}
    WHERE id = ${keepId}`);
  await tx.run(sql`UPDATE persons SET deleted_at = ${now}, updated_at = ${now}, version = version + 1 WHERE id = ${mergeId}`);

  let repointed = 0; let deduped = 0;
  for (const v of plan.moves.values()) { repointed += v.repointed; deduped += v.deduped; }
  return { items, repointed, deduped };
}
