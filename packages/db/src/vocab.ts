/**
 * Bundle A — Research Flow Unification (2026-05-23).
 * Single source of truth for research-flow enum values. Imports from this file
 * are mandatory; literal vocab strings are forbidden outside migrations and
 * tests (enforced by packages/db/__tests__/vocab-consistency.test.ts).
 *
 * See: docs/superpowers/specs/2026-05-23-research-flow-unification-bundle-a-design.md
 */

// Relationship types — see spec §3.1.
// `spouse` = legally/socially declared marriage
// `partner` = asserted but undocumented union
export const RELATIONSHIP_TYPES = ['parent_child', 'spouse', 'partner', 'sibling'] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

// Confidence bands — see spec §3.2.
// `high`     — corroborated by ≥2 independent derivative sources, or 1 primary
// `medium`   — 1 derivative source with no contradictions, or AI-extracted w/ source
// `low`      — single source with ambiguous signal, or AI inference no direct source
// `unknown`  — no signal yet (initial state for partial extractions)
// `contested` is orthogonal (boolean), NOT a confidence level.
// NOTE: research_facts.confidence still uses 'disputed' on disk; aligned in
// Bundle A Task 3 (migration + backfill).
export const CONFIDENCE_BANDS = ['high', 'medium', 'low', 'unknown'] as const;
export type Confidence = (typeof CONFIDENCE_BANDS)[number];

// Provenance — see spec §4.
// `cited`          — has sourceCitationId set (formal citation)
// `derived`        — has researchItemId set, no formal citation yet
// `user_inference` — neither set, but user explicitly tagged it as their reasoning
export const PROVENANCE_VALUES = ['cited', 'derived', 'user_inference'] as const;
export type Provenance = (typeof PROVENANCE_VALUES)[number];

// research_items lifecycle — renamed from draft/ready/promoted/merged/dismissed (spec §3.3).
export const RESEARCH_ITEM_STATUSES = ['collected', 'processed', 'extracted', 'discarded'] as const;
export type ResearchItemStatus = (typeof RESEARCH_ITEM_STATUSES)[number];

// factsheet lifecycle — unchanged (spec §3.4).
export const FACTSHEET_STATUSES = ['draft', 'ready', 'promoted', 'merged', 'dismissed'] as const;
export type FactsheetStatus = (typeof FACTSHEET_STATUSES)[number];

// Numeric → categorical banding for AI tool confidence input (spec §3.2).
// Edges: 0.20, 0.55, 0.85. Test cases in propose-relationship-banding.test.ts.
export function bandConfidence(score: number): Confidence {
  if (score >= 0.85) return 'high';
  if (score >= 0.55) return 'medium';
  if (score >= 0.20) return 'low';
  return 'unknown';
}

// Bundle C 2026-05-24: rubric metadata for the inline HoverCard explanation.
// Strings live in apps/web/messages/{en,ru}.json under the `rubric` namespace;
// this constant maps each band to its i18n key and a score-range label.
// AST guard packages/db/__tests__/vocab-consistency.test.ts extends to forbid
// literal rubric copy outside vocab.ts + messages/*.json.
export const CONFIDENCE_BAND_META: Record<Confidence, {
  messageKey: `rubric.${Confidence}`;
  scoreLabel: string;
}> = {
  high:    { messageKey: 'rubric.high',    scoreLabel: 'score ≥ 0.85' },
  medium:  { messageKey: 'rubric.medium',  scoreLabel: '0.55 ≤ score < 0.85' },
  low:     { messageKey: 'rubric.low',     scoreLabel: '0.20 ≤ score < 0.55' },
  unknown: { messageKey: 'rubric.unknown', scoreLabel: 'score < 0.20' },
} as const;

// Bundle D 2026-05-25: refusal-kind constants for cluster operations.
// Mirror the `.kind` field of the corresponding error classes in
// `packages/research/src/factsheets/cluster.ts`. The AST guard in
// `packages/db/__tests__/vocab-consistency.test.ts` enforces the match.
// See: docs/superpowers/specs/2026-05-25-research-flow-unification-bundle-d-design.md §5.1.
export const CLUSTER_OP_REFUSAL_KINDS = [
  'ClusterDetachNotSupported',
  'ClusterMemberUseClusterUnmerge',
  'LegacyClusterNotSupported',
] as const;
export type ClusterOpRefusalKind = (typeof CLUSTER_OP_REFUSAL_KINDS)[number];

// Bundle E 2026-05-26: research-log search-attempts vocab.
// See: docs/superpowers/specs/2026-05-26-research-flow-unification-bundle-e-design.md §2.2.
//
// Declaration order = canonical UI order. Frequent providers first; ad-hoc kinds
// (archive/library/family/other) last. The 4 ad-hoc kinds use the free-text
// `provider_label` column for the actual name (E-Q4).
export const SEARCH_PROVIDER_KINDS = [
  'familysearch',
  'ancestry',
  'myheritage',
  'findmypast',
  'geni',
  'wikitree',
  'archive',
  'library',
  'family',
  'other',
] as const;
export type SearchProviderKind = (typeof SEARCH_PROVIDER_KINDS)[number];

// Bundle E 2026-05-26: outcome enum (E-Q7).
// `found`        — search produced a relevant record; user should link a research_item.
// `negative`     — searched, nothing relevant. Requires notes (E-Q8).
// `inconclusive` — possible matches but no decisive evidence. Requires notes (E-Q8).
export const SEARCH_OUTCOMES = ['found', 'negative', 'inconclusive'] as const;
export type SearchOutcome = (typeof SEARCH_OUTCOMES)[number];

// Bundle E 2026-05-26: outcomes that require non-empty `notes` at the route layer.
// `found` is exempt — the linked research_item carries the evidence (E-Q8).
// The AST guard in vocab-consistency.test.ts enforces:
//   SEARCH_OUTCOMES_REQUIRING_NOTES ⊆ SEARCH_OUTCOMES
//   'found' ∉ SEARCH_OUTCOMES_REQUIRING_NOTES
export const SEARCH_OUTCOMES_REQUIRING_NOTES = ['negative', 'inconclusive'] as const;
export type SearchOutcomeRequiringNotes = (typeof SEARCH_OUTCOMES_REQUIRING_NOTES)[number];

// Fact types — single source of truth for research_facts.fact_type.
// There is no CHECK constraint on the column (plain TEXT NOT NULL in the DDL),
// so adding a value needs no schema change; every enum list in the repo
// (Drizzle schema, zod, SQL IN-lists, UI maps) derives from this array.
// `name` is a full name ("Given /Surname/" or as written); `given_name` holds
// the given name with patronymic ("Pyotr Sergeevich"); `surname` the surname.
// `sex` takes one of FACT_SEX_VALUES.
export const FACT_TYPES = [
  'name', 'given_name', 'surname', 'sex',
  'birth_date', 'birth_place', 'death_date', 'death_place',
  'marriage_date', 'marriage_place', 'residence', 'occupation',
  'immigration', 'military_service', 'religion', 'ethnicity',
  'parent_name', 'spouse_name', 'sibling_name', 'child_name', 'other',
] as const;
export type FactType = (typeof FACT_TYPES)[number];

// Values of a `sex` fact; same codes as persons.sex.
export const FACT_SEX_VALUES = ['M', 'F', 'U'] as const;
export type FactSex = (typeof FACT_SEX_VALUES)[number];

// Fact types that name a relative; they link factsheets and feed the
// relationship hints.
export const RELATIVE_FACT_TYPES = ['parent_name', 'spouse_name', 'sibling_name'] as const;

// Map AI tool input enum (3-value) → factType for the new factsheet path. Spec §2.2.
// 'spouse' is intentionally omitted — the AI tool's 3-value input enum has no
// 'spouse' arm; it emits 'partner' and the user can upgrade to 'spouse' during
// factsheet review. See spec §2.2 and §3.1.
export function relationshipToFactType(
  rel: Exclude<RelationshipType, 'spouse'>,
): 'parent_name' | 'spouse_name' | 'sibling_name' {
  if (rel === 'parent_child') return 'parent_name';
  if (rel === 'partner') return 'spouse_name';
  return 'sibling_name';
}

// How a research item relates to the event it records.
// `primary`    — made at or near the event by someone who witnessed it
//                (a register entry, a census sheet, a gravestone).
// `derivative` — copied or compiled from another record (an index, a
//                transcription, a published extract).
// `authored`   — a narrative written later (a book, a family tree, an article).
// A null source_kind is unknown; the confidence rule treats it as `derivative`.
export const SOURCE_KINDS = ['primary', 'derivative', 'authored'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

// Where a candidate stands on a research thread. A `rejected` candidate is
// kept, with its reason, so the same dead end is not walked twice.
export const CANDIDATE_STATUSES = ['open', 'likely', 'rejected'] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

// Role a candidate plays for the target of a thread.
export const CANDIDATE_ROLES = ['parent', 'spouse', 'child', 'sibling', 'same_person'] as const;
export type CandidateRole = (typeof CANDIDATE_ROLES)[number];

// Verdict of one date-plausibility check between a candidate and a target.
export const DATE_CHECK_VERDICTS = ['impossible', 'unlikely', 'ok', 'unknown'] as const;
export type DateCheckVerdict = (typeof DATE_CHECK_VERDICTS)[number];

// Tree groups (background frames on the canvas). Client-safe: no database imports here.
export const TREE_GROUP_KINDS = ['manual', 'place'] as const;
export type TreeGroupKind = (typeof TREE_GROUP_KINDS)[number];
export const TREE_GROUP_MEMBER_MODES = ['include', 'exclude'] as const;
export type TreeGroupMemberMode = (typeof TREE_GROUP_MEMBER_MODES)[number];
/** Palette keys; the colours themselves are CSS variables (--group-<key>). */
export const TREE_GROUP_COLORS = ['sky', 'moss', 'amber', 'rose', 'slate', 'teal', 'plum', 'sand'] as const;
export type TreeGroupColor = (typeof TREE_GROUP_COLORS)[number];

// Where a pin on the map came from: set by a person, or looked up in GeoNames.
export const PLACE_LOCATION_SOURCES = ['manual', 'geonames'] as const;
export type PlaceLocationSource = (typeof PLACE_LOCATION_SOURCES)[number];
