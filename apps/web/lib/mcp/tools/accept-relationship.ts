import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { logActivity } from '@ancstra/auth';
import { withFamilyTransaction, type Database } from '@ancstra/db';
import { getRelationshipProposal, ProposalClosedError } from '@ancstra/research';
import { McpToolError, openFamily } from '../auth';
import { livingPersonIds } from '../privacy';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { runTool } from '../tool-kit';
import { ADDITIVE, familyArg } from './shared';
import { researchChanged } from '@/lib/cache/research-changed';
import { peopleAround, recordRelationshipBatch, snapshotBeforeRelationship } from '@/lib/changes/record-relationship';
import { ParentCycleError } from '@/lib/family/link-parent';
import { treeChanged } from '@/lib/live/changed';
import { TooManyParentsError } from '@/lib/queries';
import { acceptRelationshipProposal, ProposalPersonMissingError } from '@/lib/research/accept-relationship';

const LIVING_LINK_REFUSAL = 'Not added. It would change the parents or relatives of someone who may be living; the user can accept it in the Ancstra inbox.';
const SUMMARY = 'Claude connector accepted a relationship found in research';

/** Why the tree has no room for the relationship, or why the proposal is over. Names nobody. */
function refusal(err: unknown): string | null {
  if (err instanceof ProposalClosedError) {
    return err.status === 'dismissed'
      ? 'The user declined this proposal. They can reopen it in the Ancstra inbox.'
      : 'This proposal is closed already.';
  }
  if (err instanceof ProposalPersonMissingError || err instanceof ParentCycleError || err instanceof TooManyParentsError) {
    return `Not added. ${err.message}.`;
  }
  return null;
}

export function registerAcceptRelationshipTool(server: McpServer) {
  server.registerTool(
    'accept_relationship',
    {
      title: 'Add a proposed relationship to the tree',
      description:
        'Add one proposed relationship to the tree and close the proposal, as "Add to tree" in the inbox does. Only when the user asked for this link in this conversation. newParents lists everyone who got a parent, also through the link (a new sibling shares the parents): tell the user. added is false when the tree had the link already. Refused when it touches someone who may be living. Returns a batchId; undo_batch reopens the proposal. Needs the tree:edit scope and an editor role.',
      inputSchema: z.object({
        family: familyArg,
        factsheet_id: z.string().min(1).describe('The factsheetId of the proposal.'),
        reason: z.string().trim().min(3).max(500).describe('What the user asked for, in a sentence.'),
      }),
      annotations: ADDITIVE,
    },
    runTool('accept_relationship', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'family:create', TREE_EDIT_SCOPE);

      // One transaction: the link, the closed proposal and the batch that takes both back.
      const done = await withFamilyTransaction(fam.db, async (tx) => {
        const proposal = await getRelationshipProposal(tx as unknown as Database, input.factsheet_id);
        if (!proposal) throw new McpToolError(`No relationship proposal ${input.factsheet_id}. A factsheet about a person goes into the tree with promote_factsheet.`);
        const people = [proposal.person1.id, proposal.person2.id];
        const before = await snapshotBeforeRelationship(tx, input.factsheet_id, people);
        const living = await livingPersonIds(tx, peopleAround(before));
        if (people.some((id) => living.has(id))) throw new McpToolError(LIVING_LINK_REFUSAL);

        const result = await acceptRelationshipProposal(tx, { factsheetId: input.factsheet_id, actorId: caller.userId });
        const batch = await recordRelationshipBatch(tx, { userId: caller.userId, tokenId: caller.tokenId, before, summary: SUMMARY });
        if (batch.newParents.some((p) => living.has(p.parentId) || living.has(p.childId))) throw new McpToolError(LIVING_LINK_REFUSAL);
        return { ...batch, familyId: result!.familyId, added: result!.added, relation: proposal.relation, people, threadId: proposal.threadId };
      }).catch((err: unknown) => {
        const message = refusal(err);
        throw message ? new McpToolError(message) : err;
      });

      researchChanged({ factsheets: [input.factsheet_id], thread: done.threadId });
      treeChanged(fam.familyId);
      revalidateTag('dashboard-stats', 'max');
      revalidateTag('activity', 'max');
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'relationship_added',
        entityType: 'family',
        entityId: done.familyId,
        summary: SUMMARY,
        metadata: {
          via: 'mcp', tokenId: caller.tokenId, batchId: done.batchId, factsheetId: input.factsheet_id, relation: done.relation, reason: input.reason,
        },
      });
      return {
        factsheetId: input.factsheet_id,
        relationship: done.relation,
        person1Id: done.people[0],
        person2Id: done.people[1],
        added: done.added,
        newParents: done.newParents,
        batchId: done.batchId,
      };
    }),
  );
}
