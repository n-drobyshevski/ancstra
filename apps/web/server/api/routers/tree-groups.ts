import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { logActivity } from '@ancstra/auth';
import { createTRPCRouter, protectedProcedure } from '../trpc';
import {
  TreeGroupError,
  createGroup,
  createGroupSchema,
  deleteGroup,
  listGroups,
  listPlaceOptions,
  previewPlaceQuery,
  setMembers,
  updateGroup,
  updateGroupPatchSchema,
} from '@/lib/tree-groups/service';
import { groupsChanged } from '@/lib/live/changed';

/** Expected failures become BAD_REQUEST / NOT_FOUND; anything else is a real error. */
async function mapErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof TreeGroupError) {
      throw new TRPCError({ code: err.kind === 'not_found' ? 'NOT_FOUND' : 'BAD_REQUEST', message: err.message });
    }
    throw err;
  }
}

const groupId = z.string().min(1);
const membersInput = z.object({ groupId, personIds: z.array(z.string().min(1)).min(1).max(500) });

/**
 * Tree groups: tinted frames behind people on the canvas. Viewers read
 * (`tree:view`); editors and up write (`person:edit`). Groups never change
 * the tree itself, so there is no tree cache to invalidate: the canvas
 * refetches `list` (react-query) after each mutation, and `groupsChanged` tells
 * the family's other open canvases to do the same.
 */
export const treeGroupsRouter = createTRPCRouter({
  list: protectedProcedure
    .meta({ permission: 'tree:view' })
    .query(({ ctx }) => listGroups(ctx.familyDb)),

  placeOptions: protectedProcedure
    .meta({ permission: 'tree:view' })
    .query(({ ctx }) => listPlaceOptions(ctx.familyDb)),

  previewPlace: protectedProcedure
    .meta({ permission: 'tree:view' })
    .input(z.object({ placeQuery: z.string().trim().max(120) }))
    .query(async ({ ctx, input }) => {
      const r = await previewPlaceQuery(ctx.familyDb, input.placeQuery);
      return { count: r.count, places: r.places.slice(0, 20) };
    }),

  create: protectedProcedure
    .meta({ permission: 'person:edit' })
    .input(createGroupSchema)
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        const group = await createGroup(ctx.familyDb, input, ctx.userId!);
        groupsChanged(ctx.familyId);
        await logActivity(ctx.centralDb, {
          familyId: ctx.familyId,
          userId: ctx.userId!,
          action: 'tree_group_created',
          entityType: 'tree_group',
          entityId: group.id,
          summary: `Created the tree group “${group.name}”`,
          metadata: { name: group.name, kind: group.kind },
        });
        return group;
      }),
    ),

  update: protectedProcedure
    .meta({ permission: 'person:edit' })
    .input(z.object({ id: groupId, patch: updateGroupPatchSchema }))
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        const group = await updateGroup(ctx.familyDb, input.id, input.patch);
        groupsChanged(ctx.familyId);
        // Toggling the eye is a per-click preference-like change; do not flood the feed with it.
        const keys = Object.keys(input.patch);
        if (!(keys.length === 1 && keys[0] === 'visible') && !(keys.length === 1 && keys[0] === 'sortOrder')) {
          await logActivity(ctx.centralDb, {
            familyId: ctx.familyId,
            userId: ctx.userId!,
            action: 'tree_group_updated',
            entityType: 'tree_group',
            entityId: group.id,
            summary: `Updated the tree group “${group.name}”`,
            metadata: { name: group.name, changed: keys },
          });
        }
        return group;
      }),
    ),

  delete: protectedProcedure
    .meta({ permission: 'person:edit' })
    .input(z.object({ id: groupId }))
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        const group = await deleteGroup(ctx.familyDb, input.id);
        groupsChanged(ctx.familyId);
        await logActivity(ctx.centralDb, {
          familyId: ctx.familyId,
          userId: ctx.userId!,
          action: 'tree_group_deleted',
          entityType: 'tree_group',
          entityId: group.id,
          summary: `Deleted the tree group “${group.name}”`,
          metadata: { name: group.name },
        });
        return { id: group.id };
      }),
    ),

  addMembers: protectedProcedure
    .meta({ permission: 'person:edit' })
    .input(membersInput)
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        const group = await setMembers(ctx.familyDb, input.groupId, { add: input.personIds });
        groupsChanged(ctx.familyId);
        return group;
      }),
    ),

  removeMembers: protectedProcedure
    .meta({ permission: 'person:edit' })
    .input(membersInput)
    .mutation(({ ctx, input }) =>
      mapErrors(async () => {
        const group = await setMembers(ctx.familyDb, input.groupId, { remove: input.personIds });
        groupsChanged(ctx.familyId);
        return group;
      }),
    ),
});
