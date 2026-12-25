import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, blob, index, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core';
import { persons } from './family-schema';

// ==================== MEDIA (photos of people) ====================
// The bytes live in `media_files`, apart from `media`, so that listing photos
// never reads them and no query that selects a whole `media` row can pull them in.
export const media = sqliteTable('media', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  /** Size in bytes of the stored full image, not of the uploaded file. */
  fileSize: integer('file_size').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  caption: text('caption'),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

// `thumb` is declared before `full`: SQLite reads a row's columns in order, so
// a thumbnail is served without walking the full image's pages.
export const mediaFiles = sqliteTable('media_files', {
  mediaId: text('media_id').primaryKey().references(() => media.id, { onDelete: 'cascade' }),
  thumb: blob('thumb', { mode: 'buffer' }).notNull(),
  full: blob('full', { mode: 'buffer' }).notNull(),
});

// A photo can show several people. `is_portrait` marks the one a person chose
// as their picture; without one, their oldest photo is used.
export const mediaPersons = sqliteTable('media_persons', {
  mediaId: text('media_id').notNull().references(() => media.id, { onDelete: 'cascade' }),
  personId: text('person_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  isPortrait: integer('is_portrait', { mode: 'boolean' }).notNull().default(false),
}, (table) => [
  primaryKey({ columns: [table.mediaId, table.personId] }),
  index('idx_media_persons_person').on(table.personId),
  uniqueIndex('idx_media_persons_portrait').on(table.personId).where(sql`is_portrait = 1`),
]);
