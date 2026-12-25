import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { logActivity } from '@ancstra/auth';
import { createdItems, recordItems, startBatch, withFamilyTransaction } from '@ancstra/db';
import { McpToolError, openFamily } from '../auth';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { runTool } from '../tool-kit';
import { invalidateTags } from '@/server/api/cache';
import { photosChanged } from '@/lib/live/changed';
import { MAX_CAPTION_LENGTH } from '@/lib/photos/constants';
import { fetchImage, ImageLinkError } from '@/lib/photos/fetch-image';
import { processPhoto, UnreadablePhotoError } from '@/lib/photos/process';
import { findSamePhoto, insertPhoto } from '@/lib/photos/service';
import { LIVING_EDIT_REFUSAL } from './person-edit';
import { familyArg } from './shared';

async function downloadPhoto(url: string) {
  try {
    return await processPhoto(await fetchImage(url));
  } catch (err) {
    if (err instanceof ImageLinkError || err instanceof UnreadablePhotoError) throw new McpToolError(err.message);
    throw err;
  }
}

/** What the file is called on the site it came from. */
function fileNameOf(url: string): string {
  const last = new URL(url).pathname.split('/').pop() ?? '';
  try {
    return decodeURIComponent(last).slice(0, 255) || 'photo';
  } catch {
    return last.slice(0, 255);
  }
}

export function registerPhotoTools(server: McpServer) {
  server.registerTool(
    'add_photo',
    {
      title: 'Add a photo to a person',
      description:
        'Attach one photo to a person already in the tree. Ancstra downloads it from `image_url` and keeps its own copy, so pass the address of the picture itself (JPEG, PNG, WebP or TIFF), not of the page it is on. Only a photo of this very person: the page it comes from must identify them by more than the name (dates, place, relatives). Never a namesake, a generated picture or a stand-in. Needs a `reason` that says why it is this person, and either `source_id` (a research item from save_source for that page) or `user_supplied: true` (the user gave you the picture). Put where the photo comes from in `caption`: the family sees it under the photo. The first photo becomes the person\'s main one; another can be chosen in the app. The same picture is not added to a person twice. A living person is refused unless the user explicitly named them in this conversation and you pass `user_named_person: true`. Returned as one change batch (batchId); undo_batch deletes the photo again. Needs a token with the tree:edit scope and the editor, admin or owner role.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().min(1),
        image_url: z.string().max(2000).describe('Direct https link to the image file.'),
        caption: z.string().trim().max(MAX_CAPTION_LENGTH).optional().describe('Shown under the photo: who, where, when, and where it was published.'),
        reason: z.string().trim().min(3).max(500).describe('Why this is a photo of this person, in a sentence. Stored with the change.'),
        source_id: z.string().optional().describe('An existing research item id (from save_source): the page that shows this photo.'),
        user_supplied: z.boolean().optional().describe('True when the user gave you this photo (no source).'),
        user_named_person: z.boolean().optional().describe('Only for a living person: true when the user explicitly named them.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    runTool('add_photo', async (input, { centralDb, caller }) => {
      const { db, familyId, familyName } = await openFamily(centralDb, caller, input.family, 'media:upload', TREE_EDIT_SCOPE);

      if (!input.source_id && !input.user_supplied) {
        throw new McpToolError('Say where the photo comes from: pass source_id (a research item from save_source) or user_supplied: true when the user gave it to you.');
      }
      const person = (await db.all<{ is_living: number }>(sql`SELECT is_living FROM persons WHERE id = ${input.person_id} AND deleted_at IS NULL`))[0];
      if (!person) throw new McpToolError(`No person ${input.person_id} in ${familyName}.`);
      if (person.is_living && !input.user_named_person) throw new McpToolError(LIVING_EDIT_REFUSAL);
      if (input.source_id && (await db.all(sql`SELECT 1 FROM research_items WHERE id = ${input.source_id}`)).length === 0) {
        throw new McpToolError(`No research item ${input.source_id}. Save the source with save_source first.`);
      }

      const processed = await downloadPhoto(input.image_url);
      const source = input.source_id ?? 'user_supplied';

      const { photo, batchId } = await withFamilyTransaction(db, async (tx) => {
        const same = await findSamePhoto(tx, input.person_id, processed);
        if (same) throw new McpToolError(`This person already has this photo (${same}). Nothing was added.`);
        const photo = await insertPhoto(tx, input.person_id, processed, {
          fileName: fileNameOf(input.image_url),
          userId: caller.userId,
          caption: input.caption,
        });
        const batch = await startBatch(tx, {
          kind: 'photo_add',
          createdBy: caller.userId,
          tokenId: caller.tokenId,
          summary: `add_photo ${input.person_id}: ${input.reason} [${source}] ${input.image_url}`,
          createdAt: photo.createdAt,
        });
        await recordItems(tx, batch.id, [...createdItems('media', [photo.id]), ...createdItems('media_persons', [input.person_id])]);
        return { photo, batchId: batch.id };
      });

      photosChanged(familyId);
      await logActivity(centralDb, {
        familyId,
        userId: caller.userId,
        action: 'media_uploaded',
        entityType: 'person',
        entityId: input.person_id,
        summary: 'Added a photo through the Claude connector',
        metadata: {
          via: 'mcp', tokenId: caller.tokenId, batchId, photoId: photo.id, source,
          // Viewers can read this, and may not see a living person's photo. The change batch has both.
          ...(person.is_living ? {} : { reason: input.reason, imageUrl: input.image_url }),
        },
      });
      invalidateTags(['activity']);
      return { id: input.person_id, photoId: photo.id, width: photo.width, height: photo.height, batchId };
    }),
  );
}
