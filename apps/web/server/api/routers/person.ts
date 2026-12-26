import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { centralSchema, setUnconfirmed, withFamilyTransaction } from '@ancstra/db';
import { logActivity } from '@ancstra/auth';
import { createTRPCRouter, protectedProcedure } from '../trpc';
import { invalidateTags } from '../cache';
import { treeChanged } from '@/lib/live/changed';
import { getCachedPersonDetail, getCachedCitationCount } from '@/lib/cache/person';
import { insertRelatedPerson } from './person/_logic';
import { PERSON_MUTATION_TAGS, createRelatedPersonSchema } from './person/_shared';

export const personRouter = createTRPCRouter({
  fetchDetail: protectedProcedure
    .meta({ permission: 'tree:view' })
    .input(z.object({ personId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const [detail, citationCount] = await Promise.all([
        getCachedPersonDetail(ctx.dbFilename!, input.personId),
        getCachedCitationCount(ctx.dbFilename!, input.personId),
      ]);

      return { detail, citationCount };
    }),

  createRelated: protectedProcedure
    .meta({ permission: 'person:create' })
    .input(createRelatedPersonSchema)
    .mutation(async ({ ctx, input }) => {
      const { relation, ofPersonId, siblingIds, ...personInput } = input;
      // Read the family's configured default privacy level so new persons
      // pick it up automatically. Falls back to 'private' if the family
      // row is somehow missing (matches the historical schema default).
      const family = await ctx.centralDb
        .select({ defaultPrivacyLevel: centralSchema.familyRegistry.defaultPrivacyLevel })
        .from(centralSchema.familyRegistry)
        .where(eq(centralSchema.familyRegistry.id, ctx.familyId!))
        .get();
      const personId = await insertRelatedPerson(
        ctx.familyDb!,
        personInput,
        { relation: relation ?? null, ofPersonId: ofPersonId ?? null, siblingIds },
        ctx.userId,
        family?.defaultPrivacyLevel ?? 'private',
      );
      invalidateTags(PERSON_MUTATION_TAGS);
      treeChanged(ctx.familyId!);
      return { personId };
    }),

  /** Marks people as unconfirmed, or confirms them. Returns who changed, so
   *  the caller can offer to undo exactly that. */
  setUnconfirmed: protectedProcedure
    .meta({ permission: 'person:edit' })
    .input(z.object({ personIds: z.array(z.string().min(1)).min(1).max(5000), unconfirmed: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const changed = await withFamilyTransaction(ctx.familyDb!, (tx) => setUnconfirmed(tx, input.personIds, input.unconfirmed));
      if (changed.length === 0) return { changed };
      // The quality score only counts confirmed people.
      invalidateTags([...PERSON_MUTATION_TAGS, 'quality']);
      treeChanged(ctx.familyId!);
      const people = `${changed.length} ${changed.length === 1 ? 'person' : 'people'}`;
      await logActivity(ctx.centralDb, {
        familyId: ctx.familyId!,
        userId: ctx.userId!,
        action: 'person_edited',
        entityType: 'person',
        entityId: changed.length === 1 ? changed[0] : undefined,
        summary: input.unconfirmed ? `Marked ${people} as unconfirmed` : `Confirmed ${people}`,
        metadata: { count: changed.length, sampleIds: changed.slice(0, 5) },
      });
      return { changed };
    }),
});
