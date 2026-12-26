import { withFamilyTransaction, type Database, type FamilyDatabase } from '@ancstra/db';
import { ProposalClosedError, getRelationshipProposal, markProposalAccepted, type RelationshipProposal } from '@ancstra/research';
import { connectPeople } from '@/lib/family/connect-people';

/** One of the two people was deleted or merged into someone else. */
export class ProposalPersonMissingError extends Error {
  constructor() {
    super('One of the two people is no longer in the tree');
    this.name = 'ProposalPersonMissingError';
  }
}

/**
 * Add a proposed relationship to the tree and close the proposal, both or
 * neither. Returns null when the factsheet is not a proposal.
 */
export async function acceptRelationshipProposal(
  familyDb: FamilyDatabase,
  input: { factsheetId: string; actorId: string; threadId?: string | null },
): Promise<{ proposal: RelationshipProposal; familyId: string; added: boolean } | null> {
  return withFamilyTransaction(familyDb, async (txDb) => {
    const tx = txDb as unknown as Database;
    const proposal = await getRelationshipProposal(tx, input.factsheetId);
    if (!proposal) return null;
    if (proposal.status !== 'draft' && proposal.status !== 'ready') throw new ProposalClosedError(proposal.status);
    if (!proposal.person1.inTree || !proposal.person2.inTree) throw new ProposalPersonMissingError();

    const { familyId, added } = await connectPeople(tx, {
      relation: proposal.relation,
      person1Id: proposal.person1.id,
      person2Id: proposal.person2.id,
    });
    await markProposalAccepted(tx, proposal, { ...input, familyId });
    return { proposal, familyId, added };
  });
}
