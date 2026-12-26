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
 * People editing in the app send `base` instead: the value each field had when
 * they started. Only a field whose stored value has changed since then is a
 * conflict, so two people can edit different fields of one person. It also
 * notices edits that don't bump the version, such as an event's own dialog.
 *
 * It returns the rows as they were before (for a change batch) and the names of
 * the fields that really changed. It does not refresh `person_summary` or caches
 * and does not log: those belong after the transaction.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { events, personNames, persons, syncUnconfirmedGroups, type FamilyDatabase } from '@ancstra/db';
import { dateFieldsFromText, livingColumns, statedLiving, type LivingSource } from '@ancstra/shared';

export interface PersonUpdateFields {
  givenName?: string;
  surname?: string;
  sex?: 'M' | 'F' | 'U';
  /** What somebody says; null has it worked out from the dates again. */
  isLiving?: boolean | null;
  /** Not yet shown to belong to this family. */
  unconfirmed?: boolean;
  notes?: string | null;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
}

/** What the edited fields held when the editor opened them; null and '' both mean empty. */
export type PersonUpdateBase = { [K in keyof PersonUpdateFields]?: PersonUpdateFields[K] | null };

export type PersonRow = Record<string, unknown>;

export interface PersonUpdateBefore {
  person: PersonRow;
  /** The primary name row, when there was one. */
  name: PersonRow | null;
  /** Birth/death rows written: `before` is null for a row this update inserted, `removed` marks one it deleted. */
  events: Array<{ id: string; eventType: 'birth' | 'death'; before: PersonRow | null; removed?: true }>;
}

export type PersonUpdateResult =
  | { status: 'not_found' }
  /** `fields` names the fields that differ from `base`; empty for a stale version. */
  | { status: 'conflict'; fields: Array<keyof PersonUpdateFields> }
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

/** Fields being edited whose stored value is neither what the editor started from nor what they typed. */
function changedSince(
  base: PersonUpdateBase,
  data: PersonUpdateFields,
  stored: Record<keyof PersonUpdateFields, unknown>,
): Array<keyof PersonUpdateFields> {
  const norm = (v: unknown) => (typeof v === 'string' ? nextText(v, null) : v ?? null);
  return (Object.keys(stored) as Array<keyof PersonUpdateFields>).filter((f) =>
    data[f] !== undefined && base[f] !== undefined &&
    norm(stored[f]) !== norm(base[f]) && norm(stored[f]) !== norm(data[f]));
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);

export async function applyPersonUpdate(
  tx: FamilyDatabase,
  id: string,
  data: PersonUpdateFields,
  opts: { expectedVersion?: number; base?: PersonUpdateBase; now?: string; skipIfUnchanged?: boolean } = {},
): Promise<PersonUpdateResult> {
  const now = opts.now ?? new Date().toISOString();

  const [person] = await tx.all<PersonRow>(sql`SELECT * FROM persons WHERE id = ${id} AND deleted_at IS NULL`);
  if (!person) return { status: 'not_found' };
  // Someone who is not ours can't be confirmed; they are brought back first (lib/persons/rule-out.ts).
  if (person.ruled_out_at) data = { ...data, unconfirmed: undefined };
  const [name] = await tx.all<PersonRow>(sql`SELECT * FROM person_names WHERE person_id = ${id} AND is_primary = 1 LIMIT 1`);
  // The event the person's page shows (see assemblePersonDetail): the earliest dated one.
  const rowsOf = (type: 'birth' | 'death') =>
    tx.all<PersonRow>(sql`SELECT * FROM events WHERE person_id = ${id} AND event_type = ${type} ORDER BY date_sort ASC NULLS LAST, rowid LIMIT 1`);
  const [birth] = await rowsOf('birth');
  const [death] = await rowsOf('death');

  const stated = statedLiving({ isLiving: Boolean(person.is_living), livingSource: person.living_source as LivingSource | null });

  if (opts.base) {
    const fields = changedSince(opts.base, data, {
      givenName: name?.given_name,
      surname: name?.surname,
      sex: person.sex,
      isLiving: stated,
      unconfirmed: Boolean(person.unconfirmed),
      birthDate: birth?.date_original,
      birthPlace: birth?.place_text,
      deathDate: death?.date_original,
      deathPlace: death?.place_text,
      notes: person.notes,
    });
    if (fields.length > 0) return { status: 'conflict', fields };
  }

  // What would really change.
  const changed: string[] = [];
  if (data.givenName !== undefined && name && data.givenName !== name.given_name) changed.push('given_name');
  if (data.surname !== undefined && name && data.surname !== name.surname) changed.push('surname');
  if (data.sex !== undefined && data.sex !== person.sex) changed.push('sex');
  if (data.isLiving !== undefined && data.isLiving !== stated) changed.push('is_living');
  if (data.unconfirmed !== undefined && Number(data.unconfirmed) !== Number(person.unconfirmed)) changed.push('unconfirmed');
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
  if (data.isLiving !== undefined) Object.assign(personUpdates, livingColumns(data.isLiving));
  if (data.unconfirmed !== undefined) personUpdates.unconfirmed = data.unconfirmed;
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
  if (rowsChanged === 0) return { status: 'conflict', fields: [] };
  if (changed.includes('unconfirmed')) await syncUnconfirmedGroups(tx, [id], data.unconfirmed!);

  // 2. Primary name.
  if (name && (data.givenName !== undefined || data.surname !== undefined)) {
    const nameUpdates: Record<string, unknown> = {};
    if (data.givenName !== undefined) nameUpdates.givenName = data.givenName;
    if (data.surname !== undefined) nameUpdates.surname = data.surname;
    await tx.update(personNames).set(nameUpdates).where(eq(personNames.id, name.id as string)).run();
  }

  // 3 and 4. Birth and death events: update the first one, insert, or remove one left empty.
  const written: PersonUpdateBefore['events'] = [];
  const upsert = async (type: 'birth' | 'death', row: PersonRow | undefined, date?: string, place?: string) => {
    if (date === undefined && place === undefined) return;
    const empty = nextText(date, (row?.date_original as string | null) ?? null) === null
      && nextText(place, (row?.place_text as string | null) ?? null) === null;
    // Nothing entered and nothing stored: an empty death would make the person deceased.
    if (!row && empty) return;
    if (row) {
      // Clearing the last thing an event says takes the event away, for the same reason.
      const cleared = empty && (row.date_original != null || row.place_text != null) && !row.description
        && (await tx.all(sql`SELECT 1 FROM source_citations WHERE event_id = ${row.id} LIMIT 1`)).length === 0;
      if (cleared) {
        await tx.delete(events).where(eq(events.id, row.id as string)).run();
        written.push({ id: row.id as string, eventType: type, before: row, removed: true });
        return;
      }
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
