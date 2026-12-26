import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { placeLocations, type FamilyDatabase, type PlaceLocationSource } from '@ancstra/db';
import { createTRPCRouter, protectedProcedure } from '../trpc';
import { getLivingThreshold } from '@/lib/auth/living-threshold';
import { isLookupConfigured, lookUpPlace, PlaceLookupError, type PlaceCandidate } from '@/lib/map/geonames';
import { loadMapData } from '@/lib/map/map-data';
import { MAX_PLACE_TEXT, placeKey } from '@/lib/map/place-key';

const placeText = z
  .string()
  .trim()
  .max(MAX_PLACE_TEXT)
  .refine((text) => placeKey(text) !== '', 'Place text is required');

async function savePin(
  db: FamilyDatabase,
  text: string,
  pin: { lat: number; lng: number; source: PlaceLocationSource; matchedName?: string; externalId?: string },
  userId: string,
) {
  const row = {
    placeText: text,
    latitude: pin.lat,
    longitude: pin.lng,
    source: pin.source,
    matchedName: pin.matchedName ?? null,
    externalId: pin.externalId ?? null,
    createdBy: userId,
    updatedAt: new Date().toISOString(),
  };
  await db
    .insert(placeLocations)
    .values({ placeKey: placeKey(text), ...row })
    .onConflictDoUpdate({ target: placeLocations.placeKey, set: row });
}

/**
 * The map: events by place, and where each place is. Everyone who sees the tree
 * sees the map; editors and up place pins. Pins are a layer of their own and
 * never change an event, so there is no tree cache to invalidate.
 */
export const mapRouter = createTRPCRouter({
  data: protectedProcedure
    .meta({ permission: 'tree:view' })
    .query(async ({ ctx }) => ({
      ...(await loadMapData(ctx.familyDb, {
        hideLivingAfterYears: ctx.role === 'viewer' ? await getLivingThreshold(ctx.centralDb, ctx.familyId) : null,
      })),
      lookupAvailable: isLookupConfigured(),
    })),

  setPin: protectedProcedure
    .meta({ permission: 'event:edit' })
    .input(
      z.object({
        placeText,
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        /** The gazetteer entry the person picked. Without it, the pin was set by hand. */
        match: z.object({ externalId: z.string().min(1).max(40), name: z.string().min(1).max(300) }).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await savePin(
        ctx.familyDb,
        input.placeText,
        {
          lat: input.lat,
          lng: input.lng,
          source: input.match ? 'geonames' : 'manual',
          matchedName: input.match?.name,
          externalId: input.match?.externalId,
        },
        ctx.userId!,
      );
      return { placeKey: placeKey(input.placeText) };
    }),

  removePin: protectedProcedure
    .meta({ permission: 'event:edit' })
    .input(z.object({ placeKey: z.string().min(1).max(MAX_PLACE_TEXT) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.familyDb.delete(placeLocations).where(eq(placeLocations.placeKey, input.placeKey));
      return { placeKey: input.placeKey };
    }),

  /**
   * Looks one place up. A match that leaves no doubt is saved at once; otherwise
   * the candidates come back for a person to choose from. Failures are part of
   * the answer, because the page keeps going through its list.
   */
  lookUp: protectedProcedure
    .meta({ permission: 'event:edit' })
    .input(z.object({ placeText, locale: z.enum(['en', 'ru']) }))
    .mutation(async ({ ctx, input }): Promise<LookUpAnswer> => {
      try {
        const { sure, candidates } = await lookUpPlace(input.placeText, input.locale);
        if (sure) {
          const { externalId, name, lat, lng } = sure;
          await savePin(ctx.familyDb, input.placeText, { lat, lng, source: 'geonames', matchedName: name, externalId }, ctx.userId!);
          return { status: 'placed' };
        }
        return candidates.length > 0 ? { status: 'choose', candidates } : { status: 'none' };
      } catch (err) {
        if (err instanceof PlaceLookupError) return { status: 'failed', reason: err.reason };
        throw err;
      }
    }),
});

export type LookUpAnswer =
  | { status: 'placed' }
  | { status: 'choose'; candidates: PlaceCandidate[] }
  | { status: 'none' }
  | { status: 'failed'; reason: PlaceLookupError['reason'] };
