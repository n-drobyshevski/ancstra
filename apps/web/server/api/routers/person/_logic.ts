import type { z } from 'zod/v3';
import { eq } from 'drizzle-orm';
import type { FamilyDatabase } from '@ancstra/db';
import { persons, personNames, events, families, refreshRelatedSummaries, refreshSummary, type Database } from '@ancstra/db';
import type { createPersonSchema } from '@/lib/validation';
import { dateFieldsFromText } from '@ancstra/shared';
import { addSibling } from '@/lib/queries';
import { applyParentLinks, linkParent, type ParentLink } from '@/lib/family/link-parent';

export interface RelationContext {
  relation: string | null;
  ofPersonId: string | null;
  /** For a new father or mother: siblings of `ofPersonId` who get them too. */
  siblingIds?: string[];
}

// The 6-insert sequence has strict ordering requirements: persons must exist before
// personNames/events reference it, and families must exist before children link to them.
//
// `privacyLevel` defaults to 'private' so any caller that hasn't migrated to
// reading `family.defaultPrivacyLevel` still produces the same row shape as
// before Phase 3. Callers should pass the family's configured default.
export async function insertRelatedPerson(
  db: FamilyDatabase,
  input: z.infer<typeof createPersonSchema>,
  ctx: RelationContext,
  createdBy: string | null,
  privacyLevel: 'public' | 'private' | 'restricted' = 'private',
): Promise<string> {
  const personId = crypto.randomUUID();
  // Set inside the transaction callback (a holder, so TS keeps its type).
  const pending: { parentLinks?: { parentId: string; links: ParentLink[] } } = {};

  await db.transaction(async (tx) => {
    // A relative of someone unconfirmed is no more certain than they are.
    // Without this, adding a father to a hidden family would bring all of it
    // back onto the tree.
    const of = ctx.relation && ctx.ofPersonId
      ? await tx.select({ unconfirmed: persons.unconfirmed }).from(persons).where(eq(persons.id, ctx.ofPersonId)).get()
      : undefined;

    // Insert 1: person record
    await tx.insert(persons)
      .values({
        id: personId,
        sex: input.sex,
        isLiving: input.isLiving,
        privacyLevel,
        unconfirmed: of?.unconfirmed ?? false,
        notes: input.notes ?? null,
        createdBy,
      })
      .run();

    // Insert 2: primary name
    await tx.insert(personNames)
      .values({
        personId,
        givenName: input.givenName,
        surname: input.surname,
        nameType: 'birth',
        isPrimary: true,
      })
      .run();

    // Insert 3: birth event (if provided)
    if (input.birthDate || input.birthPlace) {
      await tx.insert(events)
        .values({
          personId,
          eventType: 'birth',
          ...dateFieldsFromText(input.birthDate),
          placeText: input.birthPlace ?? null,
        })
        .run();
    }

    // Insert 4: death event (if provided)
    if (input.deathDate || input.deathPlace) {
      await tx.insert(events)
        .values({
          personId,
          eventType: 'death',
          ...dateFieldsFromText(input.deathDate),
          placeText: input.deathPlace ?? null,
        })
        .run();
    }

    // Insert 5 & 6: family linking (relation-dependent)
    const { relation, ofPersonId } = ctx;
    if (relation && ofPersonId) {
      if (relation === 'spouse') {
        await tx.insert(families)
          .values({
            partner1Id: ofPersonId,
            partner2Id: personId,
          })
          .run();
      } else if (relation === 'father' || relation === 'mother' || relation === 'child') {
        // Same rules as every other "add relative" path: a second parent
        // fills the free slot of the child's family, so a father and a
        // mother added one at a time form one couple. Throws
        // TooManyParentsError (rolling back the new person) when the child
        // already has two parents.
        const parentId = relation === 'child' ? ofPersonId : personId;
        const childId = relation === 'child' ? personId : ofPersonId;
        const links = await linkParent(tx as unknown as Database, {
          parentId,
          childId,
          siblingIds: relation === 'child' ? undefined : ctx.siblingIds,
        });
        pending.parentLinks = { parentId, links };
      } else if (relation === 'sibling') {
        await addSibling(tx as unknown as Parameters<typeof addSibling>[0], ofPersonId, personId);
      }
    }
  });

  // Ancestor paths for the new parent-child link (outside the transaction,
  // as in the with-child route).
  const { parentLinks } = pending;
  if (parentLinks) {
    await applyParentLinks(db as unknown as Database, parentLinks.parentId, parentLinks.links);
  }

  // Person pages, lists and the tree read relatives from person_summary;
  // without these rows a new relative exists but shows up nowhere.
  await refreshRelatedSummaries(db, personId);
  if (ctx.ofPersonId) await refreshSummary(db, ctx.ofPersonId);

  return personId;
}
