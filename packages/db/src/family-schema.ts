import { sqliteTable, text, integer, real, index, unique, primaryKey } from 'drizzle-orm/sqlite-core';
import { LIVING_SOURCES } from '@ancstra/shared/living';

// ==================== PERSONS ====================
export const persons = sqliteTable('persons', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  sex: text('sex', { enum: ['M', 'F', 'U'] }).notNull().default('U'),
  // 0: deceased. 1: living, or unknown (see livingSource).
  isLiving: integer('is_living', { mode: 'boolean' }).notNull().default(true),
  privacyLevel: text('privacy_level', { enum: ['public', 'private', 'restricted'] }).notNull().default('private'),
  notes: text('notes'),
  createdBy: text('created_by'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
  deletedAt: text('deleted_at'),
  version: integer('version').notNull().default(1),
  // Not proven to belong to this family yet. The tree hides these people
  // while nothing links them to a confirmed one, and gaps and totals skip
  // them (see unconfirmed.ts).
  unconfirmed: integer('unconfirmed', { mode: 'boolean' }).notNull().default(false),
  // Why isLiving is what it is. refreshLiving() keeps both up to date (see
  // living-status.ts); write 'stated' when a person said so, and leave it
  // NULL or 'none' otherwise.
  livingSource: text('living_source', { enum: LIVING_SOURCES }),
  // "Not ours": somebody looked and this person belongs to another family.
  // Only unconfirmed people have it. They are kept, but left out wherever the
  // family is shown or counted (see ruled-out.ts).
  ruledOutAt: text('ruled_out_at'),
  ruledOutReason: text('ruled_out_reason'),
}, (table) => [
  index('idx_persons_sex').on(table.sex),
  index('idx_persons_updated_at').on(table.updatedAt),
  // Dashboard count + recent-persons sort: filters deletedAt IS NULL and
  // orders/filters by createdAt. Composite covers both single-column lookups.
  index('idx_persons_deleted_created').on(table.deletedAt, table.createdAt),
]);

// ==================== PERSON NAMES ====================
export const personNames = sqliteTable('person_names', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  personId: text('person_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  nameType: text('name_type', { enum: ['birth', 'married', 'aka', 'immigrant', 'religious'] }).notNull().default('birth'),
  prefix: text('prefix'),
  givenName: text('given_name').notNull(),
  surname: text('surname').notNull(),
  suffix: text('suffix'),
  nickname: text('nickname'),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  version: integer('version').notNull().default(1),
}, (table) => [
  index('idx_person_names_person').on(table.personId),
  index('idx_person_names_name').on(table.surname, table.givenName),
]);

// ==================== FAMILIES ====================
export const families = sqliteTable('families', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  partner1Id: text('partner1_id').references(() => persons.id, { onDelete: 'set null' }),
  partner2Id: text('partner2_id').references(() => persons.id, { onDelete: 'set null' }),
  relationshipType: text('relationship_type', {
    enum: ['married', 'civil_union', 'domestic_partner', 'unmarried', 'unknown']
  }).notNull().default('unknown'),
  validationStatus: text('validation_status', {
    enum: ['confirmed', 'proposed', 'disputed']
  }).notNull().default('confirmed'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
  deletedAt: text('deleted_at'),
  version: integer('version').notNull().default(1),
}, (table) => [
  index('idx_families_partner1').on(table.partner1Id),
  index('idx_families_partner2').on(table.partner2Id),
  index('idx_families_deleted').on(table.deletedAt),
]);

// ==================== CHILDREN ====================
export const children = sqliteTable('children', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  familyId: text('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  personId: text('person_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  childOrder: integer('child_order'),
  relationshipToParent1: text('relationship_to_parent1', {
    enum: ['biological', 'adopted', 'foster', 'step', 'unknown']
  }).notNull().default('biological'),
  relationshipToParent2: text('relationship_to_parent2', {
    enum: ['biological', 'adopted', 'foster', 'step', 'unknown']
  }).notNull().default('biological'),
  validationStatus: text('validation_status', {
    enum: ['confirmed', 'proposed', 'disputed']
  }).notNull().default('confirmed'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  version: integer('version').notNull().default(1),
}, (table) => [
  unique('uq_children_family_person').on(table.familyId, table.personId),
  index('idx_children_family').on(table.familyId, table.personId),
  index('idx_children_person').on(table.personId, table.familyId),
]);

// ==================== EVENTS ====================
export const events = sqliteTable('events', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  eventType: text('event_type').notNull(),
  dateOriginal: text('date_original'),
  dateSort: integer('date_sort'),
  dateModifier: text('date_modifier', {
    enum: ['exact', 'about', 'estimated', 'before', 'after', 'between', 'calculated', 'interpreted']
  }).default('exact'),
  dateEndSort: integer('date_end_sort'),
  placeText: text('place_text'),
  description: text('description'),
  personId: text('person_id').references(() => persons.id, { onDelete: 'cascade' }),
  familyId: text('family_id').references(() => families.id, { onDelete: 'cascade' }),
  contested: integer('contested', { mode: 'boolean' }).notNull().default(false),
  // Bundle C 2026-05-24: tracks which factsheet promoted this event.
  // Nullable for GEDCOM-imported and manually-created events.
  // PATCH-on-second-promote uses this for event dedup (see Bundle C spec §4.1).
  // Note: factsheets is defined in research-schema.ts (which imports family-schema),
  // so a direct .references(() => factsheets.id) would be circular. The FK is
  // enforced via the migration SQL and ensureFamilySchemaInner ALTER.
  sourceFactsheetId: text('source_factsheet_id'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
  version: integer('version').notNull().default(1),
}, (table) => [
  index('idx_events_person').on(table.personId, table.dateSort),
  index('idx_events_family').on(table.familyId),
  index('idx_events_type').on(table.eventType),
  // Birth-event lookup in getCachedRecentPersons filters by person + event_type
  index('idx_events_person_type').on(table.personId, table.eventType),
  index('idx_events_source_factsheet').on(table.sourceFactsheetId),
]);

// ==================== SOURCES ====================
export const sources = sqliteTable('sources', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  title: text('title').notNull(),
  author: text('author'),
  publisher: text('publisher'),
  publicationDate: text('publication_date'),
  repositoryName: text('repository_name'),
  repositoryUrl: text('repository_url'),
  sourceType: text('source_type', {
    enum: ['vital_record', 'census', 'military', 'church', 'newspaper',
      'immigration', 'land', 'probate', 'cemetery', 'photograph',
      'personal_knowledge', 'correspondence', 'book', 'online', 'other']
  }),
  notes: text('notes'),
  createdBy: text('created_by'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
  version: integer('version').notNull().default(1),
});

// ==================== SOURCE CITATIONS ====================
export const sourceCitations = sqliteTable('source_citations', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  sourceId: text('source_id').notNull().references(() => sources.id, { onDelete: 'cascade' }),
  citationDetail: text('citation_detail'),
  citationText: text('citation_text'),
  confidence: text('confidence', {
    enum: ['high', 'medium', 'low', 'disputed']
  }).notNull().default('medium'),
  personId: text('person_id').references(() => persons.id, { onDelete: 'cascade' }),
  eventId: text('event_id').references(() => events.id, { onDelete: 'cascade' }),
  familyId: text('family_id').references(() => families.id, { onDelete: 'cascade' }),
  personNameId: text('person_name_id').references(() => personNames.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  version: integer('version').notNull().default(1),
}, (table) => [
  index('idx_citations_source').on(table.sourceId),
  index('idx_citations_person').on(table.personId),
  index('idx_citations_event').on(table.eventId),
  index('idx_citations_family').on(table.familyId),
]);

// ==================== TREE LAYOUTS ====================
export const treeLayouts = sqliteTable('tree_layouts', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  layoutData: text('layout_data').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

// ==================== FAMILY USER CACHE ====================
export const familyUserCache = sqliteTable('family_user_cache', {
  userId: text('user_id').primaryKey(),
  name: text('name').notNull(),
  avatarUrl: text('avatar_url'),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

// ==================== PENDING CONTRIBUTIONS ====================
export const pendingContributions = sqliteTable('pending_contributions', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull(),
  operation: text('operation', { enum: ['create', 'update', 'delete'] }).notNull(),
  entityType: text('entity_type', { enum: ['person', 'family', 'event', 'source', 'media'] }).notNull(),
  entityId: text('entity_id'),
  payload: text('payload').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'rejected', 'revision_requested'] }).notNull().default('pending'),
  reviewerId: text('reviewer_id'),
  reviewComment: text('review_comment'),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index('idx_pending_status').on(table.status),
]);

// ==================== BIOGRAPHIES (AI-generated) ====================
export const biographies = sqliteTable('biographies', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  personId: text('person_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  tone: text('tone', { enum: ['formal', 'conversational', 'storytelling'] }).notNull(),
  length: text('length', { enum: ['brief', 'standard', 'detailed'] }).notNull(),
  focus: text('focus', { enum: ['life_overview', 'immigration', 'military', 'family_life', 'career'] }).notNull(),
  content: text('content').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  costUsd: real('cost_usd'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  unique('uq_bio_person_opts').on(table.personId, table.tone, table.length, table.focus),
  index('idx_biographies_person').on(table.personId),
]);

// ==================== HISTORICAL CONTEXT (AI-generated) ====================
export const historicalContext = sqliteTable('historical_context', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  personId: text('person_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  events: text('events').notNull(), // JSON array of { year, title, description, relevance }
  model: text('model').notNull(),
  costUsd: real('cost_usd'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  unique('uq_hist_ctx_person').on(table.personId),
]);

// ==================== ANCESTOR PATHS (closure table) ====================
export const ancestorPaths = sqliteTable('ancestor_paths', {
  ancestorId: text('ancestor_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  descendantId: text('descendant_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  depth: integer('depth').notNull(),
}, (table) => [
  index('idx_ap_descendant').on(table.descendantId, table.depth),
  index('idx_ap_ancestor').on(table.ancestorId, table.depth),
  primaryKey({ columns: [table.ancestorId, table.descendantId] }),
]);

// ==================== PERSON SUMMARY (denormalized display) ====================
//
// Denormalized facet columns (has_*, completeness, validation, sources_count)
// were added 2026-04 to let /tree and /persons read all display data from a
// single indexed scan instead of re-deriving via per-row correlated subqueries.
// All maintenance flows through person-summary.ts; mutation paths in
// apps/web/app/api/{persons,events,source-citations,...} call refreshSummary
// or refreshRelatedSummaries to keep these columns current.
export const personSummary = sqliteTable('person_summary', {
  personId: text('person_id').primaryKey().references(() => persons.id, { onDelete: 'cascade' }),
  givenName: text('given_name').notNull().default(''),
  surname: text('surname').notNull().default(''),
  sex: text('sex').notNull(),
  isLiving: integer('is_living', { mode: 'boolean' }).notNull(),
  birthDate: text('birth_date'),
  deathDate: text('death_date'),
  birthDateSort: integer('birth_date_sort'),
  deathDateSort: integer('death_date_sort'),
  birthPlace: text('birth_place'),
  deathPlace: text('death_place'),
  spouseCount: integer('spouse_count').notNull().default(0),
  childCount: integer('child_count').notNull().default(0),
  parentCount: integer('parent_count').notNull().default(0),
  // Facet columns — computed on every refreshSummary() call.
  hasName: integer('has_name', { mode: 'boolean' }).notNull().default(false),
  hasBirthEvent: integer('has_birth_event', { mode: 'boolean' }).notNull().default(false),
  hasBirthPlace: integer('has_birth_place', { mode: 'boolean' }).notNull().default(false),
  hasDeathEvent: integer('has_death_event', { mode: 'boolean' }).notNull().default(false),
  hasSource: integer('has_source', { mode: 'boolean' }).notNull().default(false),
  sourcesCount: integer('sources_count').notNull().default(0),
  completeness: integer('completeness').notNull().default(0),
  validation: text('validation', { enum: ['confirmed', 'proposed'] }).notNull().default('confirmed'),
  // Mirrors persons.updated_at so the persons-list `edited` sort is a single index seek.
  updatedAtSort: text('updated_at_sort'),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  index('idx_person_summary_validation').on(table.validation),
  index('idx_person_summary_completeness').on(table.completeness),
  index('idx_person_summary_birth_sort').on(table.birthDateSort),
  index('idx_person_summary_death_sort').on(table.deathDateSort),
  index('idx_person_summary_sources_count').on(table.sourcesCount),
  index('idx_person_summary_updated_sort').on(table.updatedAtSort),
]);

export * from './research-schema';
export * from './ai-schema';
export * from './matching-schema';
export * from './change-batches-schema';
export * from './tree-groups-schema';
export * from './media-schema';
export * from './place-locations-schema';
