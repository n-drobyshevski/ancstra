import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { logActivity } from '@ancstra/auth';
import { TREE_GROUP_COLORS, TREE_GROUP_KINDS } from '@ancstra/db/vocab';
import { McpToolError, openFamily } from '../auth';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { runTool } from '../tool-kit';
import { livingPersonIds, maskPersonsById } from '../privacy';
import { familyArg, READ_ONLY } from './shared';
import { revalidateTag } from 'next/cache';
import { groupsChanged, treeChanged } from '@/lib/live/changed';
import {
  MAX_GROUP_NAME,
  MAX_PERSON_IDS,
  MAX_PLACE_QUERY,
  TreeGroupError,
  createGroup,
  createGroupSchema,
  deleteGroup,
  getGroup,
  listGroups,
  previewPlaceQuery,
  setMembers,
  setMembersSchema,
  updateGroup,
  updateGroupPatchSchema,
  type TreeGroupRecord,
} from '@/lib/tree-groups/service';
import type { FamilyDatabase } from '@ancstra/db';

const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const WRITE_IDEMPOTENT = { ...WRITE, idempotentHint: true } as const;
const READ = { ...READ_ONLY, openWorldHint: false } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

const MEMBER_NAME_CAP = 200;
const SAMPLE = 5;

const colourArg = z.enum(TREE_GROUP_COLORS).describe(`Frame colour: ${TREE_GROUP_COLORS.join(', ')}.`);
const groupIdArg = z.string().min(1).describe('Group id from list_tree_groups.');

/** Service failures and zod issues become one message that lists every problem. */
function fail(err: unknown): never {
  if (err instanceof TreeGroupError) throw new McpToolError(err.messages.join(' '));
  throw err;
}

function parseAll<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const msgs = r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
    throw new McpToolError(`Invalid input. ${msgs.join('; ')}`);
  }
  return r.data;
}

/** A living person is an id; others are id + name (names capped to keep the answer small). */
async function maskedMembers(db: FamilyDatabase, ids: string[]) {
  const living = await livingPersonIds(db, ids);
  const named = ids.filter((id) => !living.has(id)).slice(0, MEMBER_NAME_CAP);
  const masked = new Map((await maskPersonsById(db, named)).map((p) => [p.id, p]));
  return ids.map((id) => (living.has(id) ? { id, living: true as const } : (masked.get(id) ?? { id })));
}

async function present(db: FamilyDatabase, g: TreeGroupRecord) {
  return {
    id: g.id,
    name: g.name,
    colour: g.color,
    kind: g.kind,
    placeQuery: g.placeQuery,
    visible: g.visible,
    memberCount: g.memberIds.length,
    members: await maskedMembers(db, g.memberIds),
  };
}

/** The group, and who got the unconfirmed mark because it is called that. */
async function presentSaved(familyId: string, db: FamilyDatabase, g: TreeGroupRecord, marked: string[]) {
  if (marked.length > 0) {
    treeChanged(familyId);
    for (const tag of ['dashboard', 'quality']) revalidateTag(tag, 'max');
  }
  return { ...(await present(db, g)), ...(marked.length > 0 ? { markedUnconfirmed: marked } : {}) };
}

export function registerTreeGroupTools(server: McpServer) {
  server.registerTool(
    'list_tree_groups',
    {
      title: 'List tree groups',
      description:
        'List the tinted group frames drawn behind people on the family tree canvas (for example a branch tied to a town). Returns each group with id, name, colour, kind ("manual" or "place"), placeQuery, visible, memberCount and members. Living people appear only as an id.',
      inputSchema: z.object({ family: familyArg }),
      annotations: { title: 'List tree groups', ...READ },
    },
    runTool('list_tree_groups', async (input: { family?: string }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const groups = await listGroups(fam.db);
      return { family: fam.familyName, groups: await Promise.all(groups.map((g) => present(fam.db, g))) };
    }),
  );

  server.registerTool(
    'preview_place_group',
    {
      title: 'Preview a place group',
      description:
        'Read-only: how many people a place group with this text would hold. It matches birth place and every other event place (residence, death, marriage, census), ignoring case and diacritics. Returns count, a sample of up to 5 people (living ones as an id) and the distinct place strings that matched, so you can judge whether the text is too broad or misses a variant spelling or period name.',
      inputSchema: z.object({
        family: familyArg,
        place_query: z.string().trim().min(1).max(MAX_PLACE_QUERY).describe('Text a place must contain, e.g. "Northvale".'),
      }),
      annotations: { title: 'Preview a place group', ...READ },
    },
    runTool('preview_place_group', async (input: { family?: string; place_query: string }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const r = await previewPlaceQuery(fam.db, input.place_query);
      return {
        count: r.count,
        sample: await maskedMembers(fam.db, r.personIds.slice(0, SAMPLE)),
        matchingPlaces: r.places.slice(0, 30),
      };
    }),
  );

  server.registerTool(
    'create_tree_group',
    {
      title: 'Create a tree group',
      description:
        'Create a group frame on the tree canvas. Needs a token with the tree:edit scope and an editor role; only when the user asked for it. kind "place" takes place_query (people whose birth or any event place contains it); kind "manual" takes person_ids. Returns the group with its id.',
      inputSchema: z.object({
        family: familyArg,
        name: z.string().describe(`Group name, at most ${MAX_GROUP_NAME} characters.`),
        colour: colourArg.optional(),
        kind: z.enum(TREE_GROUP_KINDS),
        place_query: z.string().optional().describe('Required for kind "place"; not allowed for "manual".'),
        person_ids: z.array(z.string()).optional().describe(`People to include (at most ${MAX_PERSON_IDS}).`),
      }),
      annotations: { title: 'Create a tree group', ...WRITE },
    },
    runTool('create_tree_group', async (input: {
      family?: string; name: string; colour?: (typeof TREE_GROUP_COLORS)[number];
      kind: (typeof TREE_GROUP_KINDS)[number]; place_query?: string; person_ids?: string[];
    }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'person:edit', TREE_EDIT_SCOPE);
      const parsed = parseAll(createGroupSchema, {
        name: input.name, color: input.colour, kind: input.kind, placeQuery: input.place_query, personIds: input.person_ids,
      });
      try {
        const group = await createGroup(fam.db, parsed, caller.userId);
        groupsChanged(fam.familyId);
        await logActivity(centralDb, {
          familyId: fam.familyId,
          userId: caller.userId,
          action: 'tree_group_created',
          entityType: 'tree_group',
          entityId: group.id,
          summary: `Created the tree group “${group.name}”`,
          metadata: { name: group.name, kind: group.kind, via: 'mcp', tokenId: caller.tokenId },
        });
        return presentSaved(fam.familyId, fam.db, group, group.marked);
      } catch (err) {
        return fail(err);
      }
    }),
  );

  server.registerTool(
    'update_tree_group',
    {
      title: 'Update a tree group',
      description:
        'Change a group frame: name, colour, place_query (place groups) or visible. Needs the tree:edit scope and an editor role. Give at least one field. Members change with set_tree_group_members.',
      inputSchema: z.object({
        family: familyArg,
        group_id: groupIdArg,
        name: z.string().optional(),
        colour: colourArg.optional(),
        place_query: z.string().optional(),
        visible: z.boolean().optional(),
      }),
      annotations: { title: 'Update a tree group', ...WRITE_IDEMPOTENT },
    },
    runTool('update_tree_group', async (input: {
      family?: string; group_id: string; name?: string; colour?: (typeof TREE_GROUP_COLORS)[number];
      place_query?: string; visible?: boolean;
    }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'person:edit', TREE_EDIT_SCOPE);
      const patch = parseAll(updateGroupPatchSchema, {
        name: input.name, color: input.colour, placeQuery: input.place_query, visible: input.visible,
      });
      const changed = Object.entries(patch).filter(([, v]) => v !== undefined).map(([k]) => k);
      if (changed.length === 0) throw new McpToolError('Nothing to change: give at least one of name, colour, place_query, visible.');
      try {
        const group = await updateGroup(fam.db, input.group_id, patch);
        groupsChanged(fam.familyId);
        await logActivity(centralDb, {
          familyId: fam.familyId,
          userId: caller.userId,
          action: 'tree_group_updated',
          entityType: 'tree_group',
          entityId: group.id,
          summary: `Updated the tree group “${group.name}”`,
          metadata: { name: group.name, changed, via: 'mcp', tokenId: caller.tokenId },
        });
        return presentSaved(fam.familyId, fam.db, group, group.marked);
      } catch (err) {
        return fail(err);
      }
    }),
  );

  server.registerTool(
    'set_tree_group_members',
    {
      title: 'Add or remove group members',
      description:
        'Add people to and/or remove people from a group. Needs the tree:edit scope and an editor role. Removing from a place group keeps a matching person out. Joining a group called “Unconfirmed” or “Не подтверждено” marks people unconfirmed.',
      inputSchema: z.object({
        family: familyArg,
        group_id: groupIdArg,
        add: z.array(z.string()).optional().describe('Person ids to add.'),
        remove: z.array(z.string()).optional().describe('Person ids to remove.'),
      }),
      annotations: { title: 'Add or remove group members', ...WRITE_IDEMPOTENT },
    },
    runTool('set_tree_group_members', async (input: { family?: string; group_id: string; add?: string[]; remove?: string[] }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'person:edit', TREE_EDIT_SCOPE);
      const parsed = parseAll(setMembersSchema, { add: input.add, remove: input.remove });
      if (!parsed.add?.length && !parsed.remove?.length) throw new McpToolError('Nothing to do: give add and/or remove.');
      try {
        const r = await setMembers(fam.db, input.group_id, parsed);
        groupsChanged(fam.familyId);
        await logActivity(centralDb, {
          familyId: fam.familyId,
          userId: caller.userId,
          action: 'tree_group_updated',
          entityType: 'tree_group',
          entityId: r.group.id,
          summary: `Changed members of the tree group “${r.group.name}” (+${r.added}, −${r.removed})`,
          metadata: { name: r.group.name, added: r.added, removed: r.removed, via: 'mcp', tokenId: caller.tokenId },
        });
        return { added: r.added, removed: r.removed, group: await presentSaved(fam.familyId, fam.db, r.group, r.marked) };
      } catch (err) {
        return fail(err);
      }
    }),
  );

  server.registerTool(
    'delete_tree_group',
    {
      title: 'Delete a tree group',
      description:
        'Delete a group frame and its membership rows. The people and the tree are untouched. Needs the tree:edit scope and an editor role; only when the user asked for it.',
      inputSchema: z.object({ family: familyArg, group_id: groupIdArg }),
      annotations: { title: 'Delete a tree group', ...DESTRUCTIVE },
    },
    runTool('delete_tree_group', async (input: { family?: string; group_id: string }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'person:edit', TREE_EDIT_SCOPE);
      try {
        await getGroup(fam.db, input.group_id);
        const group = await deleteGroup(fam.db, input.group_id);
        groupsChanged(fam.familyId);
        await logActivity(centralDb, {
          familyId: fam.familyId,
          userId: caller.userId,
          action: 'tree_group_deleted',
          entityType: 'tree_group',
          entityId: group.id,
          summary: `Deleted the tree group “${group.name}”`,
          metadata: { name: group.name, via: 'mcp', tokenId: caller.tokenId },
        });
        return { deleted: group.id, name: group.name };
      } catch (err) {
        return fail(err);
      }
    }),
  );
}
