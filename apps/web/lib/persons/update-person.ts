/**
 * The one write path for editing a person's own fields: `PUT /api/persons/[id]`
 * and the connector's `update_person` both call `applyPersonUpdate`.
 *
 * Semantics per field (same as the UI): `undefined` keeps the stored value, an
 * empty string clears it (`null`; names become `''` because they are NOT NULL),
 * anything else replaces it. Birth and death are upserted as `events` rows.
 *
 * The optimistic lock lives in here, inside the caller's transaction: the
 * `persons` row is updated with `WHERE id = ? AND version = ?` first and the
 * call stops if no row matched, so a stale write changes nothing at all. The
 * version is bumped on every edit, with or without an expected version.
 *
 * It returns the rows as they were before (for a change batch) and the names of
 * the fields that really changed. It does not refresh `person_summary` or caches
 * and does not log: those belong after the transaction.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { events, personNames, persons, type FamilyDatabase } from '@ancstra/db';
import { dateFieldsFromText } from '@ancstra/shared';

export interface PersonUpdateFields {
  givenName?: string;
  surname?: string;
  sex?: 'M' | 'F' | 'U';
  isLiving?: boolean;
  notes?: string | null;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
}

export type PersonRow = Record<string, unknown>;

export interface PersonUpdateBefore {
  person: PersonRow;
  /** The primary name row, when there was one. */
  name: PersonRow | null;
  /** Birth/death rows written: `before` is null for a row this update inserted. */
  events: Array<{ id: string; eventType: 'birth' | 'death'; before: PersonRow | null }>;
}

export type PersonUpdateResult =
  | { status: 'not_found' }
  | { status: 'conflict' }
  | { status: 'unchanged' }
  | { status: 'ok'; before: PersonUpdateBefore; changed: string[]; version: number; now: string };

/** `undefined` keeps the stored value, an empty string clears it, anything else replaces it. */
export function nextText(incoming: string | undefined, current: string | null): string | null {
  if (incoming === undefined) return current;
  const v = incoming.trim();
  return v === '' ? null : v;
}

/**
 * The date columns for an event after this edit: untouched when no date came
 * in, otherwise text, sort key, modifier and range end all from the new text
 * (empty clears them all).
 */
function nextDateColumns(incoming: string | undefined, row: PersonRow | undefined) {
  if (incoming === undefined) {
    return row
      ? {
          dateOriginal: row.date_original as string | null,
          dateSort: row.date_sort as number | null,
          dateModifier: row.date_modifier as ReturnType<typeof dateFieldsFromText>['dateModifier'],
          dateEndSort: row.date_end_sort as number | null,
        }
      : dateFieldsFromText(null);
  }
  return dateFieldsFromText(incoming);
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);

export async function applyPersonUpdate(
  tx: FamilyDatabase,
  id: string,
  data: PersonUpdateFields,
  opts: { expectedVersion?: number; now?: string; skipIfUnchanged?: boolean } = {},
): Promise<PersonUpdateResult> {
  const now = opts.now ?? new Date().toISOString();

  const [person] = await tx.all<PersonRow>(sql`SELECT * FROM persons WHERE id = ${id} AND deleted_at IS NULL`);
  if (!person) return { status: 'not_found' };
  const [name] = await tx.all<PersonRow>(sql`SELECT * FROM person_names WHERE person_id = ${id} AND is_primary = 1 LIMIT 1`);
  const rowsOf = (type: 'birth' | 'death') =>
    tx.all<PersonRow>(sql`SELECT * FROM events WHERE person_id = ${id} AND event_type = ${type} ORDER BY rowid LIMIT 1`);
  const [birth] = await rowsOf('birth');
  const [death] = await rowsOf('death');

  // What would really change.
  const changed: string[] = [];
  if (data.givenName !== undefined && name && data.givenName !== name.given_name) changed.push('given_name');
  if (data.surname !== undefined && name && data.surname !== name.surname) changed.push('surname');
  if (data.sex !== undefined && data.sex !== person.sex) changed.push('sex');
  if (data.isLiving !== undefined && Number(data.isLiving) !== Number(person.is_living)) changed.push('is_living');
  if (data.notes !== undefined && !same(data.notes, person.notes as string | null)) changed.push('notes');
  const eventFields = (type: 'birth' | 'death', row: PersonRow | undefined, date?: string, place?: string) => {
    if (date !== undefined && !same(nextText(date, null), (row?.date_original as string | null) ?? null)) changed.push(`${type}_date`);
    if (place !== undefined && !same(nextText(place, null), (row?.place_text as string | null) ?? null)) changed.push(`${type}_place`);
  };
  eventFields('birth', birth, data.birthDate, data.birthPlace);
  eventFields('death', death, data.deathDate, data.deathPlace);
  if (opts.skipIfUnchanged && changed.length === 0) return { status: 'unchanged' };

  // 1. The persons row, with the optimistic lock: nothing else is written when it does not match.
  const personUpdates: Record<string, unknown> = { updatedAt: now, version: sql`${persons.version} + 1` };
  if (data.sex !== undefined) personUpdates.sex = data.sex;
  if (data.isLiving !== undefined) personUpdates.isLiving = data.isLiving;
  if (data.notes !== undefined) personUpdates.notes = data.notes;
  const lock = await tx
    .update(persons)
    .set(personUpdates)
    .where(and(
      eq(persons.id, id),
      isNull(persons.deletedAt),
      opts.expectedVersion === undefined ? undefined : eq(persons.version, opts.expectedVersion),
    ))
    .run();
  // better-sqlite3 reports `changes`, libsql `rowsAffected`.
  const rowsChanged = (lock as unknown as Record<string, number>).changes ?? lock.rowsAffected ?? 0;
  if (rowsChanged === 0) return { status: 'conflict' };

  // 2. Primary name.
  if (name && (data.givenName !== undefined || data.surname !== undefined)) {
    const nameUpdates: Record<string, unknown> = {};
    if (data.givenName !== undefined) nameUpdates.givenName = data.givenName;
    if (data.surname !== undefined) nameUpdates.surname = data.surname;
    await tx.update(personNames).set(nameUpdates).where(eq(personNames.id, name.id as string)).run();
  }

  // 3 and 4. Birth and death events: update the first one, or insert.
  const written: PersonUpdateBefore['events'] = [];
  const upsert = async (type: 'birth' | 'death', row: PersonRow | undefined, date?: string, place?: string) => {
    if (date === undefined && place === undefined) return;
    if (row) {
      await tx.update(events).set({
        ...nextDateColumns(date, row),
        placeText: nextText(place, row.place_text as string | null),
        updatedAt: now,
      }).where(eq(events.id, row.id as string)).run();
      written.push({ id: row.id as string, eventType: type, before: row });
    } else {
      const eventId = crypto.randomUUID();
      await tx.insert(events).values({
        id: eventId,
        personId: id,
        eventType: type,
        ...nextDateColumns(date, undefined),
        placeText: nextText(place, null),
        createdAt: now,
        updatedAt: now,
      }).run();
      written.push({ id: eventId, eventType: type, before: null });
    }
  };
  await upsert('birth', birth, data.birthDate, data.birthPlace);
  await upsert('death', death, data.deathDate, data.deathPlace);

  return {
    status: 'ok',
    before: { person, name: name ?? null, events: written },
    changed,
    version: Number(person.version) + 1,
    now,
  };
}
