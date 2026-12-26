import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { logActivity } from '@ancstra/auth';
import { createTRPCRouter, protectedProcedure } from '../trpc';
import { getLivingThreshold } from '@/lib/auth/living-threshold';
import { isLookupConfigured, lookUpPlace, PlaceLookupError, type PlaceCandidate } from '@/lib/map/geonames';
import { areaSchema } from '@/lib/map/areas';
import { loadMapData } from '@/lib/map/map-data';
import { MAX_PLACE_TEXT, placeKey } from '@/lib/map/place-key';
import { removeArea, removePin, saveArea, savePin, setSurnameSpellings } from '@/lib/map/service';
import { surnameKey } from '@/lib/map/surnames';

const placeText = z
  .string()
  .trim()
  .max(MAX_PLACE_TEXT)
  .refine((text) => placeKey(text) !== '', 'Place text is required');

const surname = z.string().trim().max(120).refine((s) => surnameKey(s) !== '', 'Surname is required');

/**
 * The map: events by place, and where each place is. Everyone who sees the tree
 * sees the map; editors and up place pins, outline areas and join spellings of a
 * surname. All of it is a layer of its own that never changes the tree, so there
 * is no tree cache to invalidate.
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
      await removePin(ctx.familyDb, input.placeKey);
      return { placeKey: input.placeKey };
    }),

  saveArea: protectedProcedure
    .meta({ permission: 'event:edit' })
    .input(
      areaSchema.extend({
        /** Set to change an area that exists. */
        id: z.string().min(1).optional(),
        placeKey: z.string().min(1).max(MAX_PLACE_TEXT).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const area = await saveArea(ctx.familyDb, input, ctx.userId!);
      if (!area) throw new TRPCError({ code: 'NOT_FOUND', message: 'This area no longer exists' });
      await logActivity(ctx.centralDb, {
        familyId: ctx.familyId, userId: ctx.userId!, action: 'map_area_saved', entityType: 'map_area', entityId: area.id,
        summary: `Outlined “${area.name}” on the map`, metadata: { name: area.name },
      });
      return area;
    }),

  removeArea: protectedProcedure
    .meta({ permission: 'event:edit' })
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const area = await removeArea(ctx.familyDb, input.id);
      if (area) {
        await logActivity(ctx.centralDb, {
          familyId: ctx.familyId, userId: ctx.userId!, action: 'map_area_deleted', entityType: 'map_area', entityId: area.id,
          summary: `Removed the area “${area.name}” from the map`, metadata: { name: area.name },
        });
      }
      return { id: input.id };
    }),

  /** `others` become the only spellings that count as one with `surname`. */
  setSpellings: protectedProcedure
    .meta({ permission: 'event:edit' })
    .input(z.object({ surname, others: z.array(surname).max(50) }))
    .mutation(async ({ ctx, input }) => {
      await setSurnameSpellings(ctx.familyDb, input.surname, input.others, ctx.userId!);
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
