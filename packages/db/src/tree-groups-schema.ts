import { sqliteTable, text, integer, index, primaryKey } from 'drizzle-orm/sqlite-core';
import { persons } from './family-schema';

export const TREE_GROUP_KINDS = ['manual', 'place'] as const;
export type TreeGroupKind = (typeof TREE_GROUP_KINDS)[number];
export const TREE_GROUP_MEMBER_MODES = ['include', 'exclude'] as const;
export type TreeGroupMemberMode = (typeof TREE_GROUP_MEMBER_MODES)[number];
/** Palette keys; the colours themselves are CSS variables (--group-<key>). */
export const TREE_GROUP_COLORS = ['sky', 'moss', 'amber', 'rose', 'slate', 'teal', 'plum', 'sand'] as const;
export type TreeGroupColor = (typeof TREE_GROUP_COLORS)[number];

// ==================== TREE GROUPS (background frames on the canvas) ====================
// kind 'manual': members are the include rows. kind 'place': members are the people
// whose birth or any event place contains place_query, plus include rows, minus exclude rows.
export const treeGroups = sqliteTable('tree_groups', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  color: text('color').notNull().default('sky'),
  kind: text('kind', { enum: TREE_GROUP_KINDS }).notNull().default('manual'),
  placeQuery: text('place_query'),
  visible: integer('visible', { mode: 'boolean' }).notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

export const treeGroupMembers = sqliteTable('tree_group_members', {
  groupId: text('group_id').notNull().references(() => treeGroups.id, { onDelete: 'cascade' }),
  personId: text('person_id').notNull().references(() => persons.id, { onDelete: 'cascade' }),
  mode: text('mode', { enum: TREE_GROUP_MEMBER_MODES }).notNull().default('include'),
}, (table) => [
  primaryKey({ columns: [table.groupId, table.personId] }),
  index('idx_tree_group_members_person').on(table.personId),
]);
