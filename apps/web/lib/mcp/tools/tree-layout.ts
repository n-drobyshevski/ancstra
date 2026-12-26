import type { McpServer } from '@modelcontextprotocol/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { logActivity } from '@ancstra/auth';
import { centralSchema, treeLayouts, type CentralDatabase, type FamilyDatabase } from '@ancstra/db';
import { TREE_GROUP_COLORS } from '@ancstra/db/vocab';
import { cardSpacing, parseLayoutData } from '@/components/tree/tree-utils';
import { layoutChanged, layoutListChanged } from '@/lib/live/changed';
import {
  ArrangementError,
  overlaps,
  readArrangement,
  selectedPeople,
  type ArrangementEdits,
  type CardSelection,
} from '@/lib/tree/edit-arrangement';
import { openLayout, openLayoutForEditing, saveLayoutEdits } from '@/lib/tree/save-layout-edits';
import { McpToolError, openFamily } from '../auth';
import { livingPersonIds, maskPersonsById } from '../privacy';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { runTool } from '../tool-kit';
import { familyArg, READ_ONLY } from './shared';

const { userPreferences } = centralSchema;
const PAGE = 300;
const MAX_ENTRIES = 100;
const MAX_IDS = 500;
const OVERLAP_CAP = 20;

const layoutArg = z.string().min(1).optional().describe('Default layout if omitted.');
const point = z.object({ x: z.number(), y: z.number() });
const personIds = z.array(z.string()).min(1).max(MAX_IDS);
const include = z.enum(['descendants', 'ancestors']).optional();

/** The arrangement depends on a setting of the person whose token this is, as in the app. */
async function orderingOf(centralDb: CentralDatabase, userId: string): Promise<boolean> {
  const row = await centralDb
    .select({ on: userPreferences.treeGenealogicalOrdering })
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .get();
  return row ? row.on === 1 : true;
}

/** What the caller has to fix becomes a tool error; the rest is ours. */
async function explained<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof ArrangementError) throw new McpToolError(`${err.message} Nothing was changed.`);
    throw err;
  }
}

async function maskedNames(db: FamilyDatabase, ids: string[]) {
  const living = await livingPersonIds(db, ids);
  const named = await maskPersonsById(db, ids.filter((id) => !living.has(id)));
  const names = new Map(named.map((p) => [p.id, p.name]));
  return (id: string) => (living.has(id) ? { id, living: true as const } : { id, name: names.get(id) });
}

export function registerTreeLayoutTools(server: McpServer) {
  server.registerTool(
    'get_tree_layout',
    {
      title: 'Read the tree layout',
      description:
        `Where the cards are on the tree canvas, and their colours. x grows to the right, y downwards, from the card's top left corner. Returns the layout, its card size, other layouts, and the cards row by row, ${PAGE} per page. Living people appear only as an id.`,
      inputSchema: z.object({
        family: familyArg,
        layout_id: layoutArg,
        person_ids: personIds.optional(),
        include,
        offset: z.number().int().min(0).optional().describe('nextOffset of the last page.'),
      }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('get_tree_layout', async (input: {
      family?: string; layout_id?: string; person_ids?: string[]; include?: CardSelection['include']; offset?: number;
    }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const { data, auto, row } = await explained(
        openLayout(fam.db, { layoutId: input.layout_id, genealogicalOrdering: await orderingOf(centralDb, caller.userId) }),
      );
      const saved = parseLayoutData(row?.layoutData ?? '{}');
      const { positions, fan, nodeStyle, colors } = readArrangement(auto, saved);

      const wanted = input.person_ids && selectedPeople(data, { personIds: input.person_ids, include: input.include });
      const cards = [...positions]
        .filter(([id]) => !wanted || wanted.has(id))
        .sort(([, a], [, b]) => a.y - b.y || a.x - b.x);
      const from = input.offset ?? 0;
      const page = cards.slice(from, from + PAGE);
      const show = await maskedNames(fam.db, page.map(([id]) => id));
      const others = await fam.db.select({ id: treeLayouts.id, name: treeLayouts.name, isDefault: treeLayouts.isDefault }).from(treeLayouts).all();
      const missing = input.person_ids?.filter((id) => !positions.has(id)) ?? [];
      return {
        family: fam.familyName,
        layout: row
          ? { id: row.id, name: row.name, isDefault: row.isDefault, shape: fan ? 'fan' : 'rows' }
          : { id: null, note: 'Nobody has arranged this tree yet; these are the automatic positions.' },
        card: { size: nodeStyle, ...cardSpacing(nodeStyle) },
        ...(others.length > 1 ? { otherLayouts: others.filter((l) => l.id !== row?.id) } : {}),
        total: cards.length,
        cards: page.map(([id, at]) => ({
          ...show(id), x: Math.round(at.x), y: Math.round(at.y), ...(colors[id] ? { colour: colors[id] } : {}),
        })),
        ...(from + PAGE < cards.length ? { nextOffset: from + PAGE } : {}),
        ...(missing.length > 0 ? { notInTree: missing } : {}),
      };
    }),
  );

  server.registerTool(
    'update_tree_layout',
    {
      title: 'Arrange and colour the tree',
      description:
        'Move, reorder and colour cards on the tree canvas, for the whole family; only when the user asked. Applied in this order: arrange, order, move, colour. include brings everyone below or above along, with their partners (colour: without partners). Returns counts, cards that now overlap, and a batchId for undo_batch. Needs the tree:edit scope and an editor role.',
      inputSchema: z.object({
        family: familyArg,
        layout_id: layoutArg,
        arrange: z.enum(['rows', 'fan']).optional().describe('Auto layout of the whole tree, replacing every position. Colours stay.'),
        order: z.array(z.object({
          person_ids: personIds,
          include,
        })).max(MAX_ENTRIES).optional().describe('Two or more people from left to right, in the room they take now. Not in a fan.'),
        move: z.array(z.object({
          person_ids: personIds,
          include,
          to: point.optional().describe('For the first person; the others keep their distance.'),
          by: point.optional(),
        })).max(MAX_ENTRIES).optional().describe('Either to (a place) or by (a shift).'),
        colour: z.array(z.object({
          person_ids: personIds,
          include,
          colour: z.enum([...TREE_GROUP_COLORS, 'none']),
        })).max(MAX_ENTRIES).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    runTool('update_tree_layout', async (input: {
      family?: string;
      layout_id?: string;
      arrange?: ArrangementEdits['arrange'];
      order?: { person_ids: string[]; include?: CardSelection['include'] }[];
      move?: { person_ids: string[]; include?: CardSelection['include']; to?: z.infer<typeof point>; by?: z.infer<typeof point> }[];
      colour?: { person_ids: string[]; include?: CardSelection['include']; colour: (typeof TREE_GROUP_COLORS)[number] | 'none' }[];
    }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'person:edit', TREE_EDIT_SCOPE);
      if (!input.arrange && ![input.order, input.move, input.colour].some((list) => list?.length)) {
        throw new McpToolError('Give at least one of arrange, order, move or colour.');
      }
      const edits: ArrangementEdits = {
        arrange: input.arrange,
        order: input.order?.map((o) => ({ personIds: o.person_ids, include: o.include })),
        move: input.move?.map((m, i) => {
          const selection = { personIds: m.person_ids, include: m.include };
          if (m.to && !m.by) return { ...selection, to: m.to };
          if (m.by && !m.to) return { ...selection, by: m.by };
          throw new McpToolError(`move[${i}] needs either to or by. Nothing was changed.`);
        }),
        colour: input.colour?.map((c) => ({ personIds: c.person_ids, include: c.include, colour: c.colour === 'none' ? null : c.colour })),
      };

      const open = await explained(
        openLayoutForEditing(fam.db, { layoutId: input.layout_id, genealogicalOrdering: await orderingOf(centralDb, caller.userId) }),
      );
      if (open.created) layoutListChanged(fam.familyId);
      const { batchId, edited } = await explained(
        saveLayoutEdits(fam.db, open, edits, { userId: caller.userId, tokenId: caller.tokenId }),
      );
      const layout = { id: open.row.id, name: open.row.name };
      const { moved, coloured, after } = edited;
      if (!batchId) return { layout, moved: 0, coloured: 0, note: 'The tree already looks like this.' };

      layoutChanged(fam.familyId, layout.id);
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'tree_layout_updated',
        entityType: 'tree_layout',
        entityId: layout.id,
        summary: `Changed the tree layout “${layout.name}”`,
        metadata: { name: layout.name, moved: moved.size, coloured: coloured.size, via: 'mcp', tokenId: caller.tokenId, batchId },
      });
      const overlapping = overlaps(after.positions, moved, after.nodeStyle);
      return {
        layout,
        moved: moved.size,
        coloured: coloured.size,
        ...(overlapping.length > 0 ? { overlapCount: overlapping.length, overlapping: overlapping.slice(0, OVERLAP_CAP) } : {}),
        batchId,
      };
    }),
  );
}
