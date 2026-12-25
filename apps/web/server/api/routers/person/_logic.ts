import type { z } from 'zod/v3';
import type { FamilyDatabase } from '@ancstra/db';
import {
  persons, personNames, events, families, children,
  addChildToFamily, refreshRelatedSummaries, type Database,
} from '@ancstra/db';
import type { createPersonSchema } from '@/lib/validation';
import { parseDateToSort } from '@ancstra/shared';
import { findFamiliesAsPartner, addSibling } from '@/lib/queries';
import { attachParent } from '@/lib/family/attach-parent';

export interface RelationContext {
  relation: string | null;
  ofPersonId: string | null;
  /** Father/mother only: siblings who get the same new parent. Default: all. */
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
  let childLinks: { familyId: string; childIds: string[] } | undefined;

  await db.transaction(async (tx) => {
    // Insert 1: person record
    await tx.insert(persons)
      .values({
        id: personId,
        sex: input.sex,
        isLiving: input.isLiving,
        privacyLevel,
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
          dateOriginal: input.birthDate ?? null,
          dateSort: input.birthDate ? parseDateToSort(input.birthDate) : null,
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
          dateOriginal: input.deathDate ?? null,
          dateSort: input.deathDate ? parseDateToSort(input.deathDate) : null,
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
      } else if (relation === 'father' || relation === 'mother') {
        const attached = await attachParent(tx as unknown as Database, {
          parentId: personId,
          childId: ofPersonId,
          role: relation,
          siblingIds: ctx.siblingIds,
        });
        if (!attached.ok) throw new Error(`Could not add a parent: ${attached.reason}`);
        childLinks = attached;
      } else if (relation === 'child') {
        const partnerFams = await findFamiliesAsPartner(tx as unknown as Parameters<typeof findFamiliesAsPartner>[0], ofPersonId);
        if (partnerFams.length > 0) {
          await tx.insert(children)
            .values({
              familyId: partnerFams[0],
              personId,
            })
            .run();
          childLinks = { familyId: partnerFams[0], childIds: [personId] };
        } else {
          const famId = crypto.randomUUID();
          await tx.insert(families)
            .values({
              id: famId,
              partner1Id: ofPersonId,
            })
            .run();
          await tx.insert(children)
            .values({
              familyId: famId,
              personId,
            })
            .run();
          childLinks = { familyId: famId, childIds: [personId] };
        }
      } else if (relation === 'sibling') {
        const { familyId } = await addSibling(tx as unknown as Parameters<typeof addSibling>[0], ofPersonId, personId);
        childLinks = { familyId, childIds: [personId] };
      }
    }
  });

  // The tree reads people from their summary rows, and ancestor queries from
  // the closure table, so both have to follow every link made above.
  for (const childId of childLinks?.childIds ?? []) {
    await addChildToFamily(db, childLinks!.familyId, childId);
    await refreshRelatedSummaries(db, childId);
  }
  await refreshRelatedSummaries(db, personId);

  return personId;
}
