export type {
  RecordType,
  SearchRequest,
  SearchResult,
  RecordDetail,
  HealthStatus,
  ProviderType,
  SearchProvider,
} from './providers/types';

export { ProviderRegistry, DEFAULT_PROVIDER_TIMEOUT_MS } from './providers/registry';
export type { ProviderSearchOutcome } from './providers/registry';
export { RateLimiter } from './providers/rate-limiter';

export { MockProvider } from './providers/mock/provider';
export { NARAProvider } from './providers/nara/provider';
export { ChroniclingAmericaProvider } from './providers/chronicling-america/provider';
export { FamilySearchProvider } from './providers/familysearch/provider';
export { generateAuthUrl, exchangeCodeForTokens } from './providers/familysearch/auth';
export type { FSTokens, FSPerson, FSSearchResponse } from './providers/familysearch/types';

// FindAGrave provider uses cheerio (server-only) — import directly from
// '@ancstra/research/providers/findagrave/provider' when needed
export type { MemorialData, FamilyLink } from './providers/findagrave/parser';

export { WikiTreeProvider } from './providers/wikitree/provider';
export type { WikiTreePerson, WikiTreeSearchResponse } from './providers/wikitree/types';

export { WebSearchProvider, createWebSearchProvider, createWebSearchAdapter } from './providers/web-search/provider';
export { DomainSearchProvider, DEFAULT_DOMAIN_SEARCH_DOMAINS, hostMatches, searchWeb } from './providers/web-search/domain-search';
export { ProviderUnavailableError, RESEARCH_USER_AGENT } from './providers/errors';
export { searchArchives, ARCHIVE_ACCESS, PROVIDER_ACCESS_NOTES } from './archive-search';
export type { ArchiveSearchInput, ArchiveSearchResponse, ArchiveSourceStatus, SourceStatus } from './archive-search';
export { SearXNGAdapter } from './providers/web-search/searxng';
export { BraveSearchAdapter } from './providers/web-search/brave';
export { FallbackSearchAdapter } from './providers/web-search/fallback';
export type { WebSearchAdapter, WebSearchOptions, WebSearchResult } from './providers/web-search/types';

// Research Items CRUD
export {
  createResearchItem,
  getResearchItem,
  listResearchItems,
  updateResearchItemNotes,
  updateResearchItemEvidence,
  updateResearchItemContent,
  tagPersonToItem,
  untagPersonFromItem,
  deleteResearchItem,
  ResearchItemInUseError,
} from './items/queries';
export { countRecords, getRecordView, listPersonRecords, listRecordEntries } from './items/view';
export type { PersonSource, RecordEntry, RecordFactGroup, RecordFactView, RecordView } from './items/view';
export type { CreateResearchItemInput, ResearchItemFilters, UpdateResearchItemContentInput } from './items/queries';
export { saveResearchExcerpt } from './items/save-excerpt';
export type { SaveExcerptResult, SaveExcerptStatus } from './items/save-excerpt';
export { excerptHash } from './items/excerpt-hash';

// Research Facts CRUD
export {
  createFact,
  batchCreateFacts,
  insertFactBatch,
  getFactsByPerson,
  getFactsByResearchItem,
  getFactsByFactsheet,
  updateFact,
  deleteFact,
} from './facts/queries';
export type { CreateFactInput, UpdateFactInput } from './facts/queries';

// Scraper
export { scrapeUrl } from './scraper/url-scraper';
export { captureScreenshot } from './scraper/screenshot';
export { archiveScrapeResult } from './scraper/archiver';
export type {
  ScrapeOptions,
  ScrapeResult,
  PageMetadata,
  ScreenshotOptions,
  ArchiveResult,
} from './scraper/types';

// Conflict Detection & Resolution
export {
  detectConflicts,
  analyzePersonFacts,
  acceptPersonFact,
  FactsDoNotMatchError,
  MULTI_VALUED_TYPES,
} from './facts/conflicts';
export type { ConflictPair } from './facts/conflicts';
export { disputeFact, disputeBlocker, disputeMessage, FactDisputeError } from './facts/dispute';
export type { FactDisputeCode } from './facts/dispute';
export { compareFactValues, analyzeFacts } from './facts/conflict-rules';
export { resolveName } from './facts/name-from-facts';
export type { ResolvedName } from './facts/name-from-facts';
export * from './evidence';
export type { ValueRelation, RuleFact, FactAnalysis, FactFinding } from './facts/conflict-rules';

// Factsheets
export {
  createFactsheet,
  getFactsheet,
  listFactsheets,
  listFactsheetsWithCounts,
  updateFactsheet,
  deleteFactsheet,
  assignFactToFactsheet,
  removeFactFromFactsheet,
  createFactsheetLink,
  getFactsheetLinks,
  listAllFactsheetLinks,
  deleteFactsheetLink,
  getFactsheetCluster,
  suggestFactsheetLinks,
  detectFactsheetConflicts,
  analyzeFactsheet,
  resolveFactsheetConflict,
  isFactsheetPromotable,
  reviewFactsheet,
  livingPersonsOfFactsheets,
  describeBlocking,
  checkDuplicates,
  scoreFactsheetAgainstPerson,
  LIKELY_DUPLICATE_SCORE,
  STRONG_DUPLICATE_SCORE,
  promoteSingleFactsheet,
  promoteFactsheetCluster,
  withRelativesInTree,
  clusterFamilyBlockers,
  ClusterFamilyError,
  FactsheetNotPromotableError,
  listRelationshipProposals,
  countRelationshipProposals,
  getRelationshipProposal,
  isRelationshipProposal,
  getFactsheetView,
  listFactsheetEntries,
  listSpareFacts,
  markProposalAccepted,
  declineRelationshipProposal,
  reopenRelationshipProposal,
  ProposalClosedError,
  proposalEvidence,
  _promoteSingleFactsheetInTransaction,
  batchDismissFactsheets,
  unmergeFactsheet,
  _unmergeFactsheetInTransaction,
  isPersonDirtySincePromote,
  FactsheetNotPromotedError,
  PersonDirtyError,
  computePatchDiff,
  applyPatchDiff,
  hashPatchDiff,
  LegacyPromotionNotPatchableError,
  computePendingEdgeChanges,
  softDetachFactsheet,
  getClusterMembership,
  getClusterMemberFactsheetIds,
  getClusterMembers,
  getClusterEdgeCount,
  ClusterDetachNotSupportedError,
  ClusterMemberUseClusterUnmergeError,
  LegacyClusterNotSupportedError,
  unmergeFactsheetCluster,
  FactsheetNotPromotedAsClusterError,
  _forceRepromoteClusterMemberInTransaction,
} from './factsheets';
export type {
  Issue,
  IssueSeverity,
  FactsheetReview,
  CreateFactsheetInput,
  UpdateFactsheetInput,
  FactsheetFilters,
  FactsheetWithCounts,
  CreateFactsheetLinkInput,
  FactsheetConflict,
  PromotabilityResult,
  DuplicateMatch,
  DuplicateScore,
  PersonRecord,
  Relatives,
  PromoteSingleInput,
  PromoteSingleResult,
  PromoteClusterResult,
  LinkProblem,
  RelationshipProposal,
  FactsheetView,
  FactView,
  FactsheetLinkView,
  LinkedAs,
  ClusterMemberView,
  FactsheetEntry,
  LinkSuggestionView,
  SpareFact,
  TreeCluster,
  ProposedRelation,
  ProposalPerson,
  UnmergeFactsheetInput,
  UnmergeFactsheetResult,
  SoftDetachInput,
  SoftDetachResult,
  PatchDiff,
  FieldDelta,
  AddedEvent,
  ModifiedEvent,
  AddedCitation,
  PendingEdgeChanges,
  PendingEdgeChange,
  ClusterMembership,
  ClusterMember,
  UnmergeFactsheetClusterInput,
  UnmergeFactsheetClusterResult,
  ForceRepromoteClusterMemberInput,
  ForceRepromoteClusterMemberResult,
} from './factsheets';

// Scrape Jobs
export {
  createScrapeJob,
  getScrapeJob,
  updateScrapeJob,
  findActiveScrapeJob,
  deleteStaleJobs,
} from './items/scrape-jobs';
export type { CreateScrapeJobInput } from './items/scrape-jobs';

// ==================== AUDIT HELPERS ====================
export * from './audit';

// ==================== INBOX ====================
export * from './inbox';

// ==================== THREADS ====================
export {
  createThread,
  addEvent,
  recordEvent,
  getThreadTimeline,
  getThreadTimelinePage,
  listThreads,
  getThread,
  getPersonsTouchedByThread,
  getThreadsForPerson,
  listThreadsWithCounts,
  getThreadOverview,
  getThreadFeed,
  describeEvents,
  namePersons,
  THREAD_EVENT_KINDS,
  listCandidates,
  planCandidateChanges,
  applyCandidateChanges,
  compareCandidates,
  datesFromFacts,
  threadExists,
  checkParentChild,
  checkSpouses,
  checkLifespan,
  pauseThread,
  resolveThread,
  abandonThread,
  resumeThread,
  updateThread,
  cascade,
} from './threads';
export type {
  ThreadStatus,
  ThreadEventType,
  CreateThreadInput,
  UpdateThreadInput,
  AddEventInput,
  ListThreadsFilters,
  ListPersonsTouchedOptions,
  ThreadTimelineCursor,
  ThreadTimelinePage,
  ThreadTouchSummary,
  NamedPerson,
  ThreadListEntry,
  ThreadOverview,
  ThreadFactsheet,
  ThreadCandidate,
  ThreadSearch,
  ThreadFeedEvent,
  ThreadEventKind,
  CandidateItem,
  CandidateRow,
  PlannedCandidateChange,
  CandidateComparison,
  TargetData,
  FactLike,
  DateCheck,
  PersonDates,
  CascadeInput,
  CascadeResult,
} from './threads';

// ==================== RESEARCH LINKS (client-safe; also at '@ancstra/research/links') ====================
export * from './links';
