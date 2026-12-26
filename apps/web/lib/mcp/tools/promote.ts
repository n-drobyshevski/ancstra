import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { researchChanged } from '@/lib/cache/research-changed';
import { treeChanged } from '@/lib/live/changed';
import { z } from 'zod';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { factsheets, markNewWithoutConfirmedLink, persons, withFamilyTransaction } from '@ancstra/db';
import { logActivity } from '@ancstra/auth';
import {
  STRONG_DUPLICATE_SCORE,
  checkDuplicates,
  clusterFamilyBlockers,
  getFactsheetCluster,
  isFactsheetPromotable,
  livingPersonsOfFactsheets,
  promoteFactsheetCluster,
  promoteSingleFactsheet,
  withRelativesInTree,
} from '@ancstra/research';
import type { FamilyDatabase } from '@ancstra/db';
import { McpToolError, openFamily } from '../auth';
import { runTool } from '../tool-kit';
import { LIVING_LABEL, assertNotLiving, describeDuplicate } from '../privacy';
import { recordPromotionBatch, snapshotBeforePromotion } from '@/lib/changes/record-promotion';
import { assertThread, familyArg, logThreadEvent, threadArg } from './shared';


/** Why the links cannot be a family; a relative who may be living is not named. */
export async function familyBlockers(db: FamilyDatabase, factsheetIds: string[]): Promise<string[]> {
  const blockers = await clusterFamilyBlockers(db, factsheetIds);
  if (blockers.length === 0) return blockers;
  const living = [...(await livingPersonsOfFactsheets(db, factsheetIds)).keys()];
  const hidden = await db.select({ title: factsheets.title }).from(factsheets).where(inArray(factsheets.id, living)).all();
  return hidden.reduce((texts, { title }) => texts.map((t) => t.replaceAll(`"${title}"`, `"${LIVING_LABEL}"`)), blockers);
}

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
        d.notOurs
          ? `"${sheet.title}" looks like ${describeDuplicate(d)}, whom the user marked as not ours, score ${d.score.toFixed(2)}. Tell the user; if they do belong to the family, the user brings them back in the app (tree, Unconfirmed tab).`
          : `"${sheet.title}" looks like ${describeDuplicate(d)} already in the tree, score ${d.score.toFixed(2)}; use mode "merge" with that person or leave it to the user.`,
      );
    }
  }
  return blockers;
}

/**
 * The factsheets of a cluster that become people. Relatives in the tree
 * already are linked to, and dismissed ones are left out.
 */
async function clusterToPromote(db: FamilyDatabase, rootId: string, clusterIds: string[]): Promise<string[]> {
  const sheets = await db.select({ id: factsheets.id, title: factsheets.title, status: factsheets.status })
    .from(factsheets).where(inArray(factsheets.id, clusterIds)).all();
  const root = sheets.find((s) => s.id === rootId);
  if (!root) throw new McpToolError(`No factsheet ${rootId}.`);
  if (root.status === 'dismissed') throw new McpToolError(`Not promoted. Factsheet "${root.title}" is dismissed.`);
  const waiting = sheets.filter((s) => s.status === 'draft' || s.status === 'ready').map((s) => s.id);
  if (waiting.length === 0) throw new McpToolError(`Not promoted. "${root.title}" and everyone linked to it are in the tree already.`);
  return waiting;
}

export function registerPromoteTools(server: McpServer) {
  server.registerTool(
    'promote_factsheet',
    {
      title: 'Promote a factsheet into the tree',
      description:
        'Turn a ready factsheet into a person in the tree, with events and sources from its facts. Only call this when the user has asked you to add the person to the tree in this conversation. Needs a token with the promote scope. mode "create" adds a new person and is refused when a strong duplicate exists; "merge" adds the facts to merge_into_person_id; "cluster" adds every linked factsheet that is not in the tree yet as one family. create and cluster link the new people to relatives whose factsheets are in the tree already. Link each child to both parents when both are known: a child linked to one parent is also added to that parent\'s spouse if the group has exactly one. New people not linked to anyone confirmed are listed in unconfirmedPersonIds and hidden on the tree: tell the user. create and cluster return a batchId that undo_batch (tree:edit scope) can take back.',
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
          .select({ id: persons.id, ruledOutAt: persons.ruledOutAt })
          .from(persons)
          .where(and(eq(persons.id, input.merge_into_person_id), isNull(persons.deletedAt)))
          .get();
        if (!target) throw new McpToolError(`No person ${input.merge_into_person_id} in the tree.`);
        if (target.ruledOutAt) throw new McpToolError(`Person ${target.id} is marked as not ours. If they belong to the family after all, the user brings them back in the app first (tree, Unconfirmed tab).`);
        await assertNotLiving(fam.db, [target.id]);
      }

      // Everyone the new people are linked to, and those among them who are new.
      const groupIds = input.mode === 'cluster'
        ? await getFactsheetCluster(fam.db, input.factsheet_id)
        : input.mode === 'create'
          ? await withRelativesInTree(fam.db, input.factsheet_id)
          : [input.factsheet_id];
      const sheetIds = input.mode === 'cluster'
        ? await clusterToPromote(fam.db, input.factsheet_id, groupIds)
        : [input.factsheet_id];
      const blockers = (
        await Promise.all(sheetIds.map((id) => promotionBlockers(fam.db, id, input.mode === 'merge' ? 'merge' : 'create')))
      ).flat();
      if (groupIds.length > 1) blockers.push(...(await familyBlockers(fam.db, groupIds)));
      if (blockers.length > 0) throw new McpToolError(`Not promoted. ${blockers.join(' ')}`);

      const threadId = input.thread_id ?? null;
      // One transaction: the promotion and, for new people, the change batch that lets undo_batch take it back.
      // The promotion functions open their own transaction on the handle they get; inside this one that is a savepoint.
      const { personIds, linkedTo, unconfirmed, summary, batchId } = await withFamilyTransaction(fam.db, async (tx) => {
        const before = input.mode === 'merge' ? null : await snapshotBeforePromotion(tx, groupIds);
        const ids: string[] = [];
        let text: string;
        if (input.mode === 'cluster') {
          const result = await promoteFactsheetCluster(tx, input.factsheet_id, caller.userId, threadId);
          ids.push(...result.results.map((r) => r.personId));
          text = `Claude connector promoted a family of ${result.personsCreated} from research`;
        } else if (input.mode === 'create' && groupIds.length > 1) {
          const result = await promoteFactsheetCluster(tx, input.factsheet_id, caller.userId, threadId, { onlyThis: true });
          ids.push(...result.results.map((r) => r.personId));
          text = 'Claude connector added a person from research';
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
        const marked = before ? await markNewWithoutConfirmedLink(tx, ids) : [];
        // A merge adds facts to an existing person and creates no one; it is not batched.
        const id = before
          ? await recordPromotionBatch(tx, { userId: caller.userId, tokenId: caller.tokenId, personIds: ids, before, summary: text })
          : null;
        return { personIds: ids, linkedTo: before?.relatives ?? [], unconfirmed: marked, summary: text, batchId: id };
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
      researchChanged({ factsheets: [...sheetIds] });
      revalidateTag('dashboard-stats', 'max');
      revalidateTag('activity', 'max');

      return {
        mode: input.mode, personIds,
        ...(linkedTo.length > 0 ? { relativesInTree: linkedTo } : {}),
        ...(unconfirmed.length > 0 ? { unconfirmedPersonIds: unconfirmed } : {}),
        batchId,
      };
    }),
  );
}
