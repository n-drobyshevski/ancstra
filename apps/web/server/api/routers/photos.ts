import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { logActivity } from '@ancstra/auth';
import { createTRPCRouter, protectedProcedure } from '../trpc';
import { invalidateTags } from '../cache';
import { photosChanged } from '@/lib/live/changed';
import { MAX_CAPTION_LENGTH } from '@/lib/photos/constants';
import {
  PhotoNotFoundError,
  deletePhoto,
  findPersonName,
  listPersonPhotos,
  listPortraits,
  setCaption,
  setPortrait,
} from '@/lib/photos/service';

async function mapErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof PhotoNotFoundError) throw new TRPCError({ code: 'NOT_FOUND', message: err.message });
    throw err;
  }
}

const id = z.string().min(1);

/**
 * Photos of people. Uploading is a plain route (`POST /api/persons/:id/photos`)
 * because it carries a file; the images are served by `GET /api/photos/:id`.
 */
export const photosRouter = createTRPCRouter({
  /** The first photo is the person's picture. Viewers get no photos of living people. */
  list: protectedProcedure
    .meta({ permission: 'tree:view' })
    .input(z.object({ personId: id }))
    .query(({ ctx, input }) => listPersonPhotos(ctx.familyDb, input.personId, ctx)),

  /** Everyone's picture at once, for lists of people and the tree. */
  portraits: protectedProcedure
    .meta({ permission: 'tree:view' })
    .query(({ ctx }) => listPortraits(ctx.familyDb, ctx)),

  setPortrait: protectedProcedure
    .meta({ permission: 'media:upload' })
    .input(z.object({ personId: id, photoId: id }))
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        await setPortrait(ctx.familyDb, input.personId, input.photoId);
        photosChanged(ctx.familyId);
      }),
    ),

  setCaption: protectedProcedure
    .meta({ permission: 'media:upload' })
    .input(z.object({ photoId: id, caption: z.string().trim().max(MAX_CAPTION_LENGTH) }))
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        await setCaption(ctx.familyDb, input.photoId, input.caption || null);
        photosChanged(ctx.familyId);
      }),
    ),

  delete: protectedProcedure
    .meta({ permission: 'media:delete' })
    .input(z.object({ photoId: id }))
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        const [personId] = await deletePhoto(ctx.familyDb, input.photoId);
        photosChanged(ctx.familyId);
        await logActivity(ctx.centralDb, {
          familyId: ctx.familyId,
          userId: ctx.userId!,
          action: 'media_deleted',
          entityType: 'person',
          entityId: personId,
          summary: `Deleted a photo of ${(await findPersonName(ctx.familyDb, personId)) || 'a person'}`,
        });
        invalidateTags(['activity']);
      }),
    ),
});
