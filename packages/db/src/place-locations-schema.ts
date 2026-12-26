import { real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { PLACE_LOCATION_SOURCES } from './vocab';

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
