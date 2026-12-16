import { persons, type Database } from '@ancstra/db';
import { isNotNull, and, isNull } from 'drizzle-orm';

/**
 * Load `persons.notes` for GEDCOM export. `getTreeData` does not return notes,
 * so exports read them directly. Only persons that have a note are returned.
 */
export async function loadPersonNotes(db: Database): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: persons.id, notes: persons.notes })
    .from(persons)
    .where(and(isNotNull(persons.notes), isNull(persons.deletedAt)))
    .all();
  const map = new Map<string, string>();
  for (const r of rows) {
    if (r.notes) map.set(r.id, r.notes);
  }
  return map;
}
