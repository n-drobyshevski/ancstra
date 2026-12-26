import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { treeChanged } from '@/lib/live/changed';
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { factsheets, persons, withFamilyTransaction } from '@ancstra/db';
import { logActivity } from '@ancstra/auth';
import {
  STRONG_DUPLICATE_SCORE,
  checkDuplicates,
  clusterFamilyBlockers,
  getFactsheetCluster,
  isFactsheetPromotable,
  promoteFactsheetCluster,
  promoteSingleFactsheet,
} from '@ancstra/research';
import type { FamilyDatabase } from '@ancstra/db';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { assertNotLiving, describeDuplicate } from '../privacy';
import { recordPromotionBatch, snapshotBeforePromotion } from '@/lib/changes/record-promotion';
import { assertThread, familyArg, logThreadEvent, threadArg } from './shared';


/** Everything that must hold before a factsheet may become a person. */
export async function promotionBlockers(
  db: FamilyDatabase,
  factsheetId: string,
  mode: 'create' | 'merge',
): Promise<string[]> {
  const sheet = await db
    .select({ status: factsheets.status, title: factsheets.title })
    .from(factsheets)
    .where(eq(factsheets.id, factsheetId))
    .get();
  if (!sheet) return [`No factsheet ${factsheetId}.`];
  if (sheet.status !== 'ready') {
    return [`Factsheet "${sheet.title}" is ${sheet.status}; only ready factsheets are promoted.`];
  }
  const check = await isFactsheetPromotable(db, factsheetId);
  const blockers = [...check.blockers];
  if (mode === 'create') {
    const strong = (await checkDuplicates(db, factsheetId)).filter((d) => d.score >= STRONG_DUPLICATE_SCORE);
    for (const d of strong) {
      blockers.push(
        `"${sheet.title}" looks like ${describeDuplicate(d)} already in the tree, score ${d.score.toFixed(2)}; use mode "merge" with that person or leave it to the user.`,
      );
    }
  }
  return blockers;
}

export function registerPromoteTools(server: McpServer) {
  server.registerTool(
    'promote_factsheet',
    {
      title: 'Promote a factsheet into the tree',
      description:
        'Turn a ready factsheet into a person in the tree, with events and sources from its facts. Only call this when the user has asked you to add the person to the tree in this conversation. Needs a token with the promote scope. mode "create" adds a new person and is refused when a strong duplicate exists; "merge" adds the facts to merge_into_person_id; "cluster" promotes the factsheet and every factsheet linked to it as one family: link each child to both parents when both are known, because a child linked to one parent is also added to that parent\'s spouse if the group has exactly one. create and cluster return a batchId that undo_batch (tree:edit scope) can take back.',
      inputSchema: z.object({
        family: familyArg,
        factsheet_id: z.string().min(1),
        mode: z.enum(['create', 'merge', 'cluster']),
        merge_into_person_id: z.string().optional(),
        reason: z.string().min(10).max(1000).describe('Why the evidence is sufficient, and that the user asked for it.'),
        thread_id: threadArg,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    runTool('promote_factsheet', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'person:create', 'promote');
      await assertThread(fam.db, input.thread_id);

      if (input.mode === 'merge') {
        if (!input.merge_into_person_id) throw new McpToolError('merge_into_person_id is required for mode "merge".');
        const target = await fam.db
          .select({ id: persons.id })
          .from(persons)
          .where(and(eq(persons.id, input.merge_into_person_id), isNull(persons.deletedAt)))
          .get();
        if (!target) throw new McpToolError(`No person ${input.merge_into_person_id} in the tree.`);
        await assertNotLiving(fam.db, [target.id]);
      }

      const sheetIds = input.mode === 'cluster'
        ? await getFactsheetCluster(fam.db, input.factsheet_id)
        : [input.factsheet_id];
      const blockers = (
        await Promise.all(sheetIds.map((id) => promotionBlockers(fam.db, id, input.mode === 'merge' ? 'merge' : 'create')))
      ).flat();
      if (input.mode === 'cluster') blockers.push(...(await clusterFamilyBlockers(fam.db, sheetIds)));
      if (blockers.length > 0) throw new McpToolError(`Not promoted. ${blockers.join(' ')}`);

      const threadId = input.thread_id ?? null;
      // One transaction: the promotion and, for new people, the change batch that lets undo_batch take it back.
      // The promotion functions open their own transaction on the handle they get; inside this one that is a savepoint.
      const { personIds, summary, batchId } = await withFamilyTransaction(fam.db, async (tx) => {
        const before = input.mode === 'merge' ? null : await snapshotBeforePromotion(tx, sheetIds);
        const ids: string[] = [];
        let text: string;
        if (input.mode === 'cluster') {
          const result = await promoteFactsheetCluster(tx, input.factsheet_id, caller.userId, threadId);
          ids.push(...result.results.map((r) => r.personId));
          text = `Claude connector promoted a family of ${result.personsCreated} from research`;
        } else {
          const result = await promoteSingleFactsheet(tx, {
            factsheetId: input.factsheet_id,
            mode: input.mode,
            mergeTargetPersonId: input.merge_into_person_id,
            userId: caller.userId,
            threadId,
          });
          ids.push(result.personId);
          text = input.mode === 'create'
            ? 'Claude connector added a person from research'
            : 'Claude connector merged research into a person';
        }
        // A merge adds facts to an existing person and creates no one; it is not batched.
        const id = before
          ? await recordPromotionBatch(tx, { userId: caller.userId, tokenId: caller.tokenId, personIds: ids, before, summary: text })
          : null;
        return { personIds: ids, summary: text, batchId: id };
      });

      await logThreadEvent(fam.db, input.thread_id, {
        eventType: 'note_added',
        actorId: caller.userId,
        factsheetId: input.factsheet_id,
        reason: input.reason,
        payload: { via: 'mcp', promotedPersonIds: personIds },
      });
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: input.mode === 'merge' ? 'person_edited' : 'person_added',
        entityType: 'person',
        entityId: personIds[0],
        summary,
        metadata: { via: 'mcp', tokenId: caller.tokenId, factsheetId: input.factsheet_id, reason: input.reason, personIds, batchId },
      });

      treeChanged(fam.familyId);
      for (const tag of ['dashboard-stats', 'factsheets', 'factsheets-list', 'factsheet-count', 'inbox-count', 'activity']) {
        revalidateTag(tag, 'max');
      }
      for (const id of sheetIds) revalidateTag(`factsheet-${id}`, 'max');

      return { mode: input.mode, personIds, batchId };
    }),
  );
}
