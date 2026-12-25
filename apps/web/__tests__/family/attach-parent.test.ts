import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  addChildToFamily, children, createFamilyDb, ensureFamilySchema, families, persons,
  type Database, type FamilyDatabase,
} from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { attachParent, type AttachParentInput } from '@/lib/family/attach-parent';
import { insertRelatedPerson } from '@/server/api/routers/person/_logic';
import { createRelatedPersonFormSchema } from '@/server/api/routers/person/_shared';

const dir = mkdtempSync(path.join(tmpdir(), 'attach-parent-'));
let db: FamilyDatabase;

beforeAll(async () => {
  const url = `file:${path.join(dir, 'test.sqlite')}`;
  await runFamilySchemaDDL(url);
  db = createFamilyDb(url);
  await ensureFamilySchema(db);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(async () => {
  for (const t of ['children', 'families', 'person_names', 'ancestor_paths', 'person_summary', 'persons']) {
    await db.run(sql.raw(`DELETE FROM ${t}`));
  }
  for (const [id, sex] of Object.entries({ Anna: 'F', Bob: 'M', Cyril: 'M', Mum: 'F', Dad: 'M' })) {
    await db.insert(persons).values({ id, sex: sex as 'M' | 'F' }).run();
  }
});

async function family(id: string, partners: [string | null, string | null], kids: string[]) {
  await db.insert(families).values({ id, partner1Id: partners[0], partner2Id: partners[1] }).run();
  for (const personId of kids) {
    await db.insert(children).values({ familyId: id, personId }).run();
    await addChildToFamily(db, id, personId);
  }
}
/** Live families as `partner1+partner2: kids`, sorted. */
async function state() {
  const fams = await db.select().from(families).where(isNull(families.deletedAt)).all();
  const kids = await db.select().from(children).all();
  return fams
    .map((f) => `${f.partner1Id ?? '?'}+${f.partner2Id ?? '?'}: ${kids.filter((k) => k.familyId === f.id).map((k) => k.personId).sort().join(' ')}`)
    .sort();
}
const attach = (input: AttachParentInput) => attachParent(db as unknown as Database, input);

describe('attachParent: siblings with no known parents', () => {
  beforeEach(() => family('sibs', [null, null], ['Anna', 'Bob', 'Cyril']));

  it('gives the parent to the whole group by default', async () => {
    const result = await attach({ parentId: 'Mum', childId: 'Anna' });
    expect(result).toMatchObject({ ok: true, familyId: 'sibs' });
    expect(await state()).toEqual(['?+Mum: Anna Bob Cyril']);
  });

  it('then completes the couple with the second parent', async () => {
    await attach({ parentId: 'Mum', childId: 'Anna', role: 'mother' });
    await attach({ parentId: 'Dad', childId: 'Bob', role: 'father' });
    expect(await state()).toEqual(['Dad+Mum: Anna Bob Cyril']);
  });

  it('keeps an unchecked sibling linked as a sibling', async () => {
    const result = await attach({ parentId: 'Mum', childId: 'Anna', siblingIds: ['Bob'] });
    expect(result).toMatchObject({ ok: true, childIds: ['Anna', 'Bob'] });
    expect(await state()).toEqual(['?+?: Anna Bob Cyril', '?+Mum: Anna Bob']);
  });

  it('merges the group into the family the parent already has', async () => {
    await family('couple', ['Dad', 'Mum'], []);
    await attach({ parentId: 'Dad', childId: 'Anna' });
    expect(await state()).toEqual(['Dad+Mum: Anna Bob Cyril']);
  });

  it('dissolves the group once everyone shares the parent', async () => {
    await attach({ parentId: 'Mum', childId: 'Anna', siblingIds: ['Bob'] });
    await attach({ parentId: 'Mum', childId: 'Cyril' });
    expect(await state()).toEqual(['?+Mum: Anna Bob Cyril']);
  });

  it('leaves siblings who already have parents alone by default', async () => {
    await family('known', ['Dad', null], ['Anna']);
    expect(await attach({ parentId: 'Mum', childId: 'Cyril' })).toMatchObject({ childIds: ['Bob', 'Cyril'] });
    expect(await state()).toEqual(['?+?: Anna Bob Cyril', '?+Mum: Bob Cyril', 'Dad+?: Anna']);
  });

  it('does not turn the spouse of a chosen father into the mother', async () => {
    await family('couple', ['Dad', 'Mum'], []);
    await attach({ parentId: 'Dad', childId: 'Anna', role: 'father' });
    expect(await state()).toEqual(['Dad+?: Anna Bob Cyril', 'Dad+Mum: ']);
    // Choosing her as well puts everyone in the couple's own record.
    await attach({ parentId: 'Mum', childId: 'Anna', role: 'mother' });
    expect(await state()).toEqual(['Dad+Mum: Anna Bob Cyril']);
  });

  it('refuses a parent who is one of the siblings or their descendant', async () => {
    expect(await attach({ parentId: 'Bob', childId: 'Anna' })).toEqual({ ok: false, reason: 'cycle' });
    await family('later', ['Bob', null], ['Dad']);
    expect(await attach({ parentId: 'Dad', childId: 'Anna' })).toEqual({ ok: false, reason: 'cycle' });
  });

  it('counts a deleted parent as unknown', async () => {
    await db.update(families).set({ partner1Id: 'Dad' }).where(eq(families.id, 'sibs')).run();
    await db.update(persons).set({ deletedAt: 'x' }).where(eq(persons.id, 'Dad')).run();
    await attach({ parentId: 'Mum', childId: 'Anna' });
    expect(await state()).toEqual(['Dad+Mum: Anna Bob Cyril']);
  });
});

describe('attachParent: one parent known', () => {
  beforeEach(() => family('mums', [null, 'Mum'], ['Anna', 'Bob', 'Cyril']));

  it('splits off half-siblings without losing the shared parent', async () => {
    await attach({ parentId: 'Dad', childId: 'Anna', siblingIds: ['Bob'] });
    expect(await state()).toEqual(['?+Mum: Cyril', 'Dad+Mum: Anna Bob']);
  });

  it('moves the children to the record the couple already has', async () => {
    await family('marriage', ['Mum', 'Dad'], []);
    await db.update(children).set({ relationshipToParent2: 'adopted' })
      .where(and(eq(children.familyId, 'mums'), eq(children.personId, 'Anna'))).run();
    await attach({ parentId: 'Dad', childId: 'Anna' });
    expect(await state()).toEqual(['Mum+Dad: Anna Bob Cyril']);
    // Mum is partner 2 in one record and partner 1 in the other.
    const anna = await db.select().from(children).where(eq(children.personId, 'Anna')).get();
    expect(anna).toMatchObject({ relationshipToParent1: 'adopted', relationshipToParent2: 'biological' });
  });

  it('merges a separate record that lists only the new parent', async () => {
    await family('dads', ['Dad', null], ['Anna']);
    await attach({ parentId: 'Dad', childId: 'Bob', siblingIds: ['Anna', 'Cyril'] });
    expect(await state()).toEqual(['Dad+Mum: Anna Bob Cyril']);
  });

  it('is a no-op for the parent they already have', async () => {
    expect(await attach({ parentId: 'Mum', childId: 'Anna' })).toMatchObject({ ok: true, childIds: [] });
    expect(await state()).toEqual(['?+Mum: Anna Bob Cyril']);
  });
});

describe('attachParent: other cases', () => {
  it('uses the slot of the role for a child without a family', async () => {
    await attach({ parentId: 'Mum', childId: 'Anna', role: 'mother' });
    expect(await state()).toEqual(['?+Mum: Anna']);
  });

  it('leaves the spouse out for a child without a family too', async () => {
    await family('couple', ['Dad', 'Mum'], []);
    await attach({ parentId: 'Dad', childId: 'Anna', role: 'father' });
    expect(await state()).toEqual(['Dad+?: Anna', 'Dad+Mum: ']);
  });

  it('never overwrites a known parent', async () => {
    await family('full', ['Dad', 'Mum'], ['Anna']);
    await attach({ parentId: 'Cyril', childId: 'Anna', role: 'father' });
    expect(await state()).toEqual(['Cyril+?: Anna', 'Dad+Mum: Anna']);
  });

  it('reports a requested family that has both parents by now', async () => {
    await family('full', ['Dad', 'Mum'], ['Anna']);
    expect(await attach({ parentId: 'Cyril', childId: 'Anna', familyId: 'full' }))
      .toEqual({ ok: false, reason: 'family-changed' });
  });
});

describe('insertRelatedPerson with a father', () => {
  it('links him to the group, the tree and the ancestor table', async () => {
    await family('sibs', [null, null], ['Anna', 'Bob']);
    const id = await insertRelatedPerson(
      db,
      { givenName: 'New', surname: 'Father', sex: 'M', isLiving: false } as never,
      { relation: 'father', ofPersonId: 'Anna' },
      null,
    );
    expect(await state()).toEqual([`${id}+?: Anna Bob`]);
    const descendants = await db.all<{ d: string }>(
      sql`SELECT descendant_id d FROM ancestor_paths WHERE ancestor_id = ${id} AND depth = 1 ORDER BY d`,
    );
    expect(descendants.map((r) => r.d)).toEqual(['Anna', 'Bob']);
    const summary = await db.all(sql`SELECT 1 FROM person_summary WHERE person_id = ${id}`);
    expect(summary).toHaveLength(1);
  });
});

describe('createRelatedPersonFormSchema', () => {
  const posted = { givenName: 'New', surname: 'Father', sex: 'M', relation: 'father', ofPersonId: 'Anna' };

  it('reads the text values a form posts', () => {
    expect(createRelatedPersonFormSchema.parse({ ...posted, isLiving: 'on', siblingIds: 'Bob,Cyril' }))
      .toMatchObject({ isLiving: true, siblingIds: ['Bob', 'Cyril'] });
  });

  it('keeps "off" and "nobody" apart from a missing choice', () => {
    expect(createRelatedPersonFormSchema.parse({ ...posted, siblingIds: '' }))
      .toMatchObject({ isLiving: false, siblingIds: [] });
    expect(createRelatedPersonFormSchema.parse(posted).siblingIds).toBeUndefined();
  });
});
