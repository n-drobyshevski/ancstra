export {
  createFactsheet,
  getFactsheet,
  listFactsheets,
  listFactsheetsWithCounts,
  updateFactsheet,
  deleteFactsheet,
  assignFactToFactsheet,
  removeFactFromFactsheet,
} from './queries';
export type { CreateFactsheetInput, UpdateFactsheetInput, FactsheetFilters, FactsheetWithCounts } from './queries';

export {
  createFactsheetLink,
  getFactsheetLinks,
  deleteFactsheetLink,
  getFactsheetCluster,
  suggestFactsheetLinks,
} from './links';
export type { CreateFactsheetLinkInput } from './links';

export { listAllFactsheetLinks } from './links-queries';

export {
  detectFactsheetConflicts,
  analyzeFactsheet,
  resolveFactsheetConflict,
  isFactsheetPromotable,
} from './validation';
export type { FactsheetConflict, FactsheetAnalysis, CompatibleFactPair, PromotabilityResult } from './validation';

export { checkDuplicates, scoreFactsheetAgainstPerson, LIKELY_DUPLICATE_SCORE, STRONG_DUPLICATE_SCORE } from './duplicate-check';
export type { DuplicateMatch, DuplicateScore, PersonRecord, Relatives } from './duplicate-check';

export {
  promoteSingleFactsheet,
  promoteFactsheetCluster,
  withRelativesInTree,
  FactsheetNotPromotableError,
  _promoteSingleFactsheetInTransaction,
} from './promote';
export type { PromoteSingleInput, PromoteSingleResult, PromoteClusterResult } from './promote';

export {
  listRelationshipProposals, countRelationshipProposals,
  getRelationshipProposal,
  isRelationshipProposal,
  markProposalAccepted,
  declineRelationshipProposal,
  reopenRelationshipProposal,
  ProposalClosedError,
  proposalEvidence,
} from './relationship-proposals';
export type { RelationshipProposal, ProposedRelation, ProposalPerson } from './relationship-proposals';

export { clusterFamilyBlockers, ClusterFamilyError } from './cluster-families';
export type { LinkProblem } from './cluster-families';

export { batchDismissFactsheets } from './batch';

export {
  unmergeFactsheet,
  _unmergeFactsheetInTransaction,
  isPersonDirtySincePromote,
  FactsheetNotPromotedError,
  PersonDirtyError,
} from './unmerge';
export type { UnmergeFactsheetInput, UnmergeFactsheetResult } from './unmerge';

export {
  computePatchDiff,
  applyPatchDiff,
  hashPatchDiff,
  LegacyPromotionNotPatchableError,
  computePendingEdgeChanges,
} from './patch';
export type { PatchDiff, FieldDelta, AddedEvent, ModifiedEvent, AddedCitation, PendingEdgeChanges, PendingEdgeChange } from './patch';

export { softDetachFactsheet } from './detach';
export type { SoftDetachInput, SoftDetachResult } from './detach';

export {
  getClusterMembership,
  getClusterMemberFactsheetIds,
  getClusterMembers,
  getClusterEdgeCount,
  ClusterDetachNotSupportedError,
  ClusterMemberUseClusterUnmergeError,
  LegacyClusterNotSupportedError,
} from './cluster';
export type { ClusterMembership, ClusterMember } from './cluster';

export {
  unmergeFactsheetCluster,
  FactsheetNotPromotedAsClusterError,
} from './unmerge-cluster';
export type {
  UnmergeFactsheetClusterInput,
  UnmergeFactsheetClusterResult,
} from './unmerge-cluster';

export {
  _forceRepromoteClusterMemberInTransaction,
} from './repromote-force';
export type {
  ForceRepromoteClusterMemberInput,
  ForceRepromoteClusterMemberResult,
} from './repromote-force';

export { reviewFactsheet, livingPersonsOfFactsheets, describeBlocking } from './review';
export type { Issue, IssueSeverity, FactsheetReview } from './review';

export { getFactsheetView, listFactsheetEntries, listSpareFacts } from './view';
export type { FactsheetView, FactView, FactsheetLinkView, LinkedAs, ClusterMemberView, FactsheetEntry, LinkSuggestionView, SpareFact, TreeCluster } from './view';
