import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, isNull, sql } from 'drizzle-orm';
import { children, createFamilyDb, ensureFamilySchema, families, personNames, persons, type Database } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { TooManyParentsError } from '@/lib/queries';
import { insertRelatedPerson } from '@/server/api/routers/person/_logic';
import { createRelatedPersonSchema } from '@/server/api/routers/person/_shared';
import { ParentCycleError, applyParentLinks, findSiblingGroup, linkParent, type LinkParentInput } from '@/lib/family/link-parent';

let dir: string;
let db: Database;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'link-parent-'));
  const url = `file:${join(dir, 'family.sqlite')}`;
  await runFamilySchemaDDL(url);
  const familyDb = createFamilyDb(url);
  await ensureFamilySchema(familyDb);
  db = familyDb as unknown as Database;
  for (const id of ['Dad', 'Mum', 'Aunt', 'A', 'B', 'C']) {
    await db.insert(persons).values({ id, sex: id === 'Dad' ? 'M' : 'F', isLiving: false }).run();
    await db.insert(personNames).values({ personId: id, givenName: id, surname: 'X', nameType: 'birth', isPrimary: true }).run();
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function family(id: string, partners: string[], kids: string[]) {
  await db.insert(families).values({ id, partner1Id: partners[0] ?? null, partner2Id: partners[1] ?? null }).run();
  for (const personId of kids) await db.insert(children).values({ familyId: id, personId }).run();
}

async function link(input: LinkParentInput) {
  await applyParentLinks(db, input.parentId, await linkParent(db, input));
}

/** Every family still in use: "partners: children". */
async function state(): Promise<string[]> {
  const rows = await db
    .select({ id: families.id, p1: families.partner1Id, p2: families.partner2Id, child: children.personId })
    .from(families)
    .leftJoin(children, eq(children.familyId, families.id))
    .where(isNull(families.deletedAt))
    .all();
  const byId = new Map<string, { parents: string; kids: string[] }>();
  for (const r of rows) {
    const f = byId.get(r.id) ?? { parents: [r.p1, r.p2].filter(Boolean).sort().join('+') || 'unknown', kids: [] };
    if (r.child) f.kids.push(r.child);
    byId.set(r.id, f);
  }
  return [...byId.values()].map((f) => `${f.parents}: ${f.kids.sort().join(' ')}`).sort();
}

describe('siblings whose parents are unknown', () => {
  beforeEach(() => family('group', [], ['A', 'B', 'C']));

  it('all get the parent by default', async () => {
    await link({ parentId: 'Dad', childId: 'A' });
    expect(await state()).toEqual(['Dad: A B C']);
  });

  it('someone left out stays a sibling without the parent', async () => {
    await link({ parentId: 'Dad', childId: 'A', siblingIds: ['B'] });
    expect(await state()).toEqual(['Dad: A B', 'unknown: A B C']);
  });

  it('the group record goes once everyone has the parent', async () => {
    await link({ parentId: 'Dad', childId: 'A', siblingIds: ['B'] });
    await link({ parentId: 'Dad', childId: 'C', siblingIds: [] });
    expect(await state()).toEqual(['Dad: A B C']);
  });

  it('a second parent reaches only the chosen ones', async () => {
    await link({ parentId: 'Dad', childId: 'A', siblingIds: ['B'] });
    await link({ parentId: 'Mum', childId: 'A', siblingIds: ['B'] });
    expect(await state()).toEqual(['Dad+Mum: A B', 'unknown: A B C']);
  });

  it('does not add the spouse of the parent', async () => {
    await family('couple', ['Dad', 'Aunt'], []);
    await link({ parentId: 'Dad', childId: 'A', siblingIds: ['B'] });
    expect(await state()).toEqual(['Aunt+Dad: ', 'Dad: A B', 'unknown: A B C']);
  });

  it('a sibling with a parent of their own is left out unless chosen', async () => {
    await family('half', ['Aunt'], ['C']);
    expect((await findSiblingGroup(db, 'A'))!.withOwnParents).toEqual(new Set(['C']));
    await link({ parentId: 'Dad', childId: 'A' });
    expect(await state()).toEqual(['Aunt: C', 'Dad: A B', 'unknown: A B C']);
    await link({ parentId: 'Dad', childId: 'C' });
    expect(await state()).toEqual(['Aunt+Dad: C', 'Dad: A B']);
  });
});

describe('siblings with one known parent', () => {
  beforeEach(() => family('one', ['Dad'], ['A', 'B', 'C']));

  it('only the child gets the second parent unless siblings are chosen', async () => {
    await link({ parentId: 'Mum', childId: 'A' });
    expect(await state()).toEqual(['Dad+Mum: A', 'Dad: B C']);
  });

  it('all chosen: completes the same family', async () => {
    await link({ parentId: 'Mum', childId: 'A', siblingIds: ['B', 'C'] });
    expect(await state()).toEqual(['Dad+Mum: A B C']);
    expect(await db.select({ id: families.id }).from(families).all()).toEqual([{ id: 'one' }]);
  });

  it('some chosen: the others keep the known parent', async () => {
    await link({ parentId: 'Mum', childId: 'A', siblingIds: ['B'] });
    expect(await state()).toEqual(['Dad+Mum: A B', 'Dad: C']);
  });

  it('all chosen joins the family the couple already has', async () => {
    await family('couple', ['Mum', 'Dad'], []);
    await link({ parentId: 'Mum', childId: 'A', siblingIds: ['B', 'C'] });
    expect(await state()).toEqual(['Dad+Mum: A B C']);
  });
});

describe('refused', () => {
  it('a third parent, for the child or a chosen sibling', async () => {
    await family('group', [], ['A', 'B']);
    await family('full', ['Dad', 'Mum'], ['B']);
    await expect(linkParent(db, { parentId: 'Aunt', childId: 'B' })).rejects.toThrow(TooManyParentsError);
    await expect(linkParent(db, { parentId: 'Aunt', childId: 'A', siblingIds: ['B'] })).rejects.toThrow(TooManyParentsError);
  });

  it('a descendant as parent', async () => {
    await family('group', [], ['A', 'B']);
    await link({ parentId: 'B', childId: 'C' });
    await expect(linkParent(db, { parentId: 'C', childId: 'A' })).rejects.toThrow(ParentCycleError);
    await expect(linkParent(db, { parentId: 'A', childId: 'A' })).rejects.toThrow(ParentCycleError);
  });

  it('linking the same parent twice changes nothing', async () => {
    await family('group', [], ['A', 'B', 'C']);
    await link({ parentId: 'Dad', childId: 'A', siblingIds: ['B'] });
    const before = await state();
    await link({ parentId: 'Dad', childId: 'A', siblingIds: ['B'] });
    expect(await state()).toEqual(before);
  });
});

describe('a new father from the form', () => {
  const person = { givenName: 'New', surname: 'Father', sex: 'M', isLiving: false } as never;

  it('goes to the chosen siblings and into the ancestor table', async () => {
    await family('group', [], ['A', 'B', 'C']);
    const id = await insertRelatedPerson(db as never, person, { relation: 'father', ofPersonId: 'A', siblingIds: ['B'] }, null);
    expect(await state()).toEqual([`${id}: A B`, 'unknown: A B C']);
    const descendants = await db.all<{ d: string }>(
      sql`SELECT descendant_id d FROM ancestor_paths WHERE ancestor_id = ${id} AND depth = 1 ORDER BY d`,
    );
    expect(descendants.map((r) => r.d)).toEqual(['A', 'B']);
  });

  it('tells "nobody" apart from a missing choice', () => {
    const posted = { givenName: 'New', surname: 'Father', sex: 'M', isLiving: 'false', relation: 'father', ofPersonId: 'A' };
    expect(createRelatedPersonSchema.parse({ ...posted, siblingIds: 'B,C' }).siblingIds).toEqual(['B', 'C']);
    expect(createRelatedPersonSchema.parse({ ...posted, siblingIds: '' }).siblingIds).toEqual([]);
    expect(createRelatedPersonSchema.parse(posted).siblingIds).toBeUndefined();
  });
});

describe('a new relative of someone unconfirmed', () => {
  it('is unconfirmed too; of someone confirmed, not', async () => {
    await db.update(persons).set({ unconfirmed: true }).where(eq(persons.id, 'A')).run();
    const add = async (relation: 'father' | null, ofPersonId: string | null) => {
      const input = createRelatedPersonSchema.parse({ givenName: 'New', surname: 'X', sex: 'M', isLiving: false });
      const id = await insertRelatedPerson(db, input, { relation, ofPersonId, siblingIds: undefined }, null, 'private');
      return (await db.select({ unconfirmed: persons.unconfirmed }).from(persons).where(eq(persons.id, id)).get())!.unconfirmed;
    };
    expect(await add('father', 'A')).toBe(true);
    expect(await add('father', 'B')).toBe(false);
    expect(await add(null, null)).toBe(false);
  });
});
