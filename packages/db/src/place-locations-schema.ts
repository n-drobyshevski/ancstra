import { real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { PLACE_LOCATION_SOURCES, TREE_GROUP_COLORS } from './vocab';

// ==================== PLACE LOCATIONS (pins on the map) ====================
// Where a place text is on the map. `place_key` is the folded place text (see
// placeKey in apps/web/lib/map/place-key.ts), so one row serves every event that
// names the place. A display layer: events keep their own wording, and deleting
// a row only takes the pin off the map.
export const placeLocations = sqliteTable('place_locations', {
  placeKey: text('place_key').primaryKey(),
  placeText: text('place_text').notNull(),
  latitude: real('latitude').notNull(),
  longitude: real('longitude').notNull(),
  source: text('source', { enum: PLACE_LOCATION_SOURCES }).notNull(),
  /** The gazetteer's name for it: "Minsk, Minsk City, Belarus". Null for a pin set by hand. */
  matchedName: text('matched_name'),
  /** The gazetteer's id for it. */
  externalId: text('external_id'),
  createdBy: text('created_by').notNull(),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

// ==================== MAP AREAS (districts, parishes, estates) ====================
// A named shape drawn on the map. With `place_key` it stands for a place text
// that is a region rather than a point ("Борисовский уезд"): events there are
// shown in the middle of the area unless the place has a pin of its own.
export const mapAreas = sqliteTable('map_areas', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  color: text('color', { enum: TREE_GROUP_COLORS }).notNull(),
  /** JSON: [[lng, lat], …] in drawing order, without repeating the first corner. */
  corners: text('corners').notNull(),
  placeKey: text('place_key'),
  createdBy: text('created_by').notNull(),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (t) => [uniqueIndex('idx_map_areas_place').on(t.placeKey)]);

// ==================== SURNAME SPELLINGS ====================
// Spellings that editors joined because they are one surname ("Выдумов",
// "Выдумко", "Wydumow"). Rows with the same `set_id` belong together. Only
// the map's colors use it: people keep the surname as it is written.
export const surnameSpellings = sqliteTable('surname_spellings', {
  /** See surnameKey in apps/web/lib/map/surnames.ts. */
  surnameKey: text('surname_key').primaryKey(),
  setId: text('set_id').notNull(),
  createdBy: text('created_by').notNull(),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});
