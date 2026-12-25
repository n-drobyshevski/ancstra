import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { logActivity, requirePermission } from '@ancstra/auth';
import {
  createdItems, rebuildClosureTable, recordItems, refreshRelatedSummaries, refreshSummary, startBatch, withFamilyTransaction,
  type BatchItem, type FamilyDatabase,
} from '@ancstra/db';
import { McpToolError, openFamily } from '../auth';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { runTool } from '../tool-kit';
import { familyArg } from './shared';
import { assemblePersonDetail } from '@/lib/queries';
import { treeChanged } from '@/lib/live/changed';
import { applyPersonUpdate } from '@/lib/persons/update-person';
import { applyMerge, MERGE_FIELDS, MergeInputError, planMerge, previewHash, type MergeField } from '@/lib/persons/merge-people';
import { idempotencyKeyArg, runIdempotent } from '../idempotency';

const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false } as const;

export const LIVING_EDIT_REFUSAL =
  'This person may be living. Changing a living person needs user_named_person: true, and only when the user explicitly named this person in this conversation.';

export function revalidatePersonCaches(familyId: string, personIds: readonly string[]) {
  for (const id of personIds) revalidateTag(`person-${id}`, 'max');
  revalidateTag('persons-list', 'max');
  treeChanged(familyId);
}

export function registerPersonEditTools(server: McpServer) {
  server.registerTool(
    'update_person',
    {
      title: 'Update a person in the tree',
      description:
        'Edit one person already in the tree: given name (put a patronymic in it, as in the app), surname, sex, birth and death date and place, notes, and the living flag. A field you leave out is unchanged; an empty string clears it. Send the `version` from get_person; a stale version is refused and the error returns the current version and values. Needs a `reason` and either `source_id` (a research item from save_source; a source and a citation on the person are added, as in the app) or `user_supplied: true` (the user told you). A living person is refused unless the user explicitly named them in this conversation and you pass `user_named_person: true`; the answer is then an id only. The edit is one change batch, returned as batchId; undo_batch takes it back (restores the old values) while nothing changed since. Needs a token with the tree:edit scope and the editor, admin or owner role.',
      inputSchema: z.object({
        family: familyArg,
        person_id: z.string().min(1),
        version: z.number().int().describe('The person\'s version from get_person.'),
        given_name: z.string().max(200).optional(),
        surname: z.string().max(200).optional(),
        sex: z.enum(['M', 'F', 'U']).optional(),
        birth_date: z.string().max(100).optional().describe('Date as written in the source, e.g. "3 March 1850" or "abt 1850".'),
        birth_place: z.string().max(300).optional(),
        death_date: z.string().max(100).optional(),
        death_place: z.string().max(300).optional(),
        notes: z.string().max(10000).optional(),
        is_living: z.boolean().optional(),
        reason: z.string().trim().min(3).max(500).describe('Why this change, in a sentence. Stored with the change.'),
        source_id: z.string().optional().describe('An existing research item id (from save_source) that supports the change.'),
        user_supplied: z.boolean().optional().describe('True when the user gave you this information (no source).'),
        user_named_person: z.boolean().optional().describe('Only for a living person: true when the user explicitly named them.'),
      }),
      annotations: WRITES,
    },
    runTool('update_person', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'person:edit', TREE_EDIT_SCOPE);
      const db = fam.db;

      if (!input.source_id && !input.user_supplied) {
        throw new McpToolError('Say where the change comes from: pass source_id (a research item from save_source) or user_supplied: true when the user told you.');
      }
      const fields = {
        givenName: input.given_name?.trim(),
        surname: input.surname?.trim(),
        sex: input.sex,
        isLiving: input.is_living,
        notes: input.notes === undefined ? undefined : input.notes.trim() === '' ? null : input.notes.trim(),
        birthDate: input.birth_date,
        birthPlace: input.birth_place,
        deathDate: input.death_date,
        deathPlace: input.death_place,
      };
      if (Object.values(fields).every((v) => v === undefined)) throw new McpToolError('Nothing to change: give at least one field.');

      const target = (await db.all<{ id: string; is_living: number }>(sql`SELECT id, is_living FROM persons WHERE id = ${input.person_id} AND deleted_at IS NULL`))[0];
      if (!target) throw new McpToolError(`No person ${input.person_id} in ${fam.familyName}.`);
      const living = Boolean(target.is_living);
      if (living && !input.user_named_person) throw new McpToolError(LIVING_EDIT_REFUSAL);

      let item: { id: string; title: string; url: string | null; promotedSourceId: string | null } | undefined;
      if (input.source_id) {
        const rows = await db.all<{ id: string; title: string; url: string | null; promotedSourceId: string | null }>(
          sql`SELECT id, title, url, promoted_source_id AS promotedSourceId FROM research_items WHERE id = ${input.source_id}`);
        item = rows[0];
        if (!item) throw new McpToolError(`No research item ${input.source_id}. Save the source with save_source first.`);
      }

      const stale = async () => {
        const cur = await assemblePersonDetail(db, input.person_id);
        const current = !cur ? {} : living
          ? { version: cur.version }
          : {
              version: cur.version, givenName: cur.givenName, surname: cur.surname, sex: cur.sex, isLiving: cur.isLiving, notes: cur.notes,
              birthDate: cur.birthDate, birthPlace: cur.birthPlace, deathDate: cur.deathDate, deathPlace: cur.deathPlace,
            };
        return new McpToolError(`Version ${input.version} is stale: the person was changed since you read it. Current: ${JSON.stringify(current)}. Read get_person again and resend with the current version.`);
      };

      const done = await withFamilyTransaction(db, async (tx) => {
        const res = await applyPersonUpdate(tx, input.person_id, fields, { expectedVersion: input.version, skipIfUnchanged: true });
        if (res.status !== 'ok') return res;

        const fieldNames = res.changed.join(', ');
        const summary = `update_person ${input.person_id} (${fieldNames}): ${input.reason}${input.source_id ? ` [source ${input.source_id}]` : ' [user supplied]'}`;
        const batch = await startBatch(tx, { kind: 'person_update', createdBy: caller.userId, tokenId: caller.tokenId, summary: summary.slice(0, 1000), createdAt: res.now });
        const items: BatchItem[] = [{ tableName: 'persons', rowId: input.person_id, action: 'updated', beforeJson: JSON.stringify(res.before.person) }];
        if (res.before.name && res.changed.some((c) => c === 'given_name' || c === 'surname')) {
          items.push({ tableName: 'person_names', rowId: String(res.before.name.id), action: 'updated', beforeJson: JSON.stringify(res.before.name) });
        }
        for (const e of res.before.events) {
          items.push(e.before
            ? { tableName: 'events', rowId: e.id, action: 'updated', beforeJson: JSON.stringify(e.before) }
            : { tableName: 'events', rowId: e.id, action: 'created' });
        }

        // A cited research item becomes what the UI would create: a source and a citation on the person.
        let citationId: string | undefined;
        if (item) {
          let sourceId = item.promotedSourceId;
          if (!sourceId) {
            sourceId = crypto.randomUUID();
            await tx.run(sql`
              INSERT INTO sources (id, title, repository_url, source_type, created_by, created_at, updated_at)
              VALUES (${sourceId}, ${item.title}, ${item.url}, 'online', ${caller.userId}, ${res.now}, ${res.now})`);
            items.push(...createdItems('sources', [sourceId]));
          }
          citationId = crypto.randomUUID();
          await tx.run(sql`
            INSERT INTO source_citations (id, source_id, citation_text, confidence, person_id, created_at)
            VALUES (${citationId}, ${sourceId}, ${input.reason}, 'medium', ${input.person_id}, ${res.now})`);
          items.push(...createdItems('source_citations', [citationId]));
        }
        await recordItems(tx, batch.id, items);
        return { ...res, batchId: batch.id, citationId };
      });

      if (done.status === 'not_found') throw new McpToolError(`No person ${input.person_id} in ${fam.familyName}.`);
      if (done.status === 'conflict') throw await stale();
      if (done.status === 'unchanged') throw new McpToolError('Nothing to change: every value you sent is already stored. The person keeps version ' + input.version + '.');

      await refreshSummary(db, input.person_id);
      revalidatePersonCaches(fam.familyId, [input.person_id]);
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'person_edited',
        entityType: 'person',
        entityId: input.person_id,
        summary: 'Edited a person through the Claude connector',
        metadata: {
          via: 'mcp', tokenId: caller.tokenId, batchId: done.batchId, reason: input.reason,
          source: input.source_id ?? 'user_supplied', fields: done.changed,
        },
      });
      return { id: input.person_id, version: done.version, changed: done.changed, batchId: done.batchId, ...(done.citationId ? { citationId: done.citationId } : {}) };
    }),
  );
}

const FIELD_LABEL = MERGE_FIELDS.join(', ');

function describeValues(side: { values: Record<string, string | null> }) {
  return side.values;
}

export function registerPersonMergeTool(server: McpServer) {
  server.registerTool(
    'merge_people',
    {
      title: 'Merge two duplicate people',
      description:
        `Merge a duplicate person (merge_id) into the person who stays (keep_id) in two steps. mode "preview" writes nothing: it shows both people's fields side by side, which fields differ (${FIELD_LABEL}), the rows that would move or be dropped as duplicates per table, blockers, and a hash. mode "commit" needs that hash from a preview of the same two people (any change to either person makes it stale) and a decision {field, keep: "keep"|"merge"} for every differing field; fields where only the merged person has a value are filled in without a decision. Refused: the same person, an ancestor and a descendant, partners of each other, a deleted person. Everything that refers to the merged person (names, events, citations, family links, research facts, factsheets, ...) moves to the kept person; the merged person is soft-deleted, nothing is deleted for good. One change batch is returned as batchId and undo_batch restores the exact earlier state. Living people: a preview shows field names only, never values, unless the user explicitly named them and you pass user_named_person: true (needed to commit too). Needs a token with the tree:edit scope and an owner or admin role (person:edit and person:delete). An optional idempotency_key replays the first commit.`,
      inputSchema: z.object({
        family: familyArg,
        keep_id: z.string().min(1).describe('The person who stays.'),
        merge_id: z.string().min(1).describe('The duplicate that is merged into keep_id and removed from the tree.'),
        mode: z.enum(['preview', 'commit']),
        hash: z.string().optional().describe('The hash from the preview of these two people. Required for commit.'),
        decisions: z.array(z.object({ field: z.enum(MERGE_FIELDS), keep: z.enum(['keep', 'merge']) })).optional()
          .describe('For every differing field: keep the kept person\'s value ("keep") or take the merged person\'s ("merge").'),
        user_named_person: z.boolean().optional().describe('Only when either person is living: true when the user explicitly named them.'),
        idempotency_key: z.string().min(1).max(200).optional().describe(idempotencyKeyArg.description),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    runTool('merge_people', async (input, { centralDb, caller }) => {
      // Owner and admin hold both; there is no separate merge permission, so it needs the two it is made of.
      const fam = await openFamily(centralDb, caller, input.family, 'person:delete', TREE_EDIT_SCOPE);
      requirePermission(fam.role, 'person:edit');
      const db = fam.db;

      const analyse = async (tx: FamilyDatabase) => {
        try {
          return await planMerge(tx, input.keep_id, input.merge_id);
        } catch (err) {
          if (err instanceof MergeInputError) throw new McpToolError(err.message);
          throw err;
        }
      };

      if (input.mode === 'preview') {
        const a = await analyse(db);
        const living = a.preview.keepLiving || a.preview.mergeLiving;
        const hidden = living && !input.user_named_person;
        const side = (s: typeof a.keep, id: string, isLiving: boolean, version: number) =>
          hidden || (isLiving && !input.user_named_person)
            ? { id, version, ...(isLiving ? { living: true as const } : {}) }
            : { id, version, values: describeValues(s) };
        return {
          family: fam.familyName,
          keep: hidden && !a.preview.keepLiving ? { id: input.keep_id, version: a.preview.keepVersion } : side(a.keep, input.keep_id, a.preview.keepLiving, a.preview.keepVersion),
          merge: hidden && !a.preview.mergeLiving ? { id: input.merge_id, version: a.preview.mergeVersion } : side(a.merge, input.merge_id, a.preview.mergeLiving, a.preview.mergeVersion),
          differing: hidden ? a.preview.differing.map((d) => ({ field: d.field })) : a.preview.differing,
          fills: a.preview.fills,
          moves: a.preview.moves,
          blockers: a.preview.blockers,
          warnings: a.preview.warnings,
          hash: previewHash(fam.familyId, a.preview),
        };
      }

      if (!input.hash) throw new McpToolError('commit needs the hash from a preview of these two people. Run mode "preview" first.');
      const decisionList = input.decisions ?? [];
      const { result, replayed } = await runIdempotent({
        db,
        userId: caller.userId,
        tool: 'merge_people',
        key: input.idempotency_key,
        request: { family: fam.familyId, keep: input.keep_id, merge: input.merge_id, hash: input.hash, decisions: [...decisionList].sort((x, y) => (x.field < y.field ? -1 : 1)) },
        write: async (tx) => {
          const a = await analyse(tx);
          if (previewHash(fam.familyId, a.preview) !== input.hash) {
            throw new McpToolError('The hash does not match: one of the two people or the rows around them changed since the preview, or the ids differ. Preview again, then commit with the new hash.');
          }
          if (a.preview.blockers.length > 0) throw new McpToolError(`These two people cannot be merged: ${a.preview.blockers.join(' ')}`);
          if ((a.preview.keepLiving || a.preview.mergeLiving) && !input.user_named_person) throw new McpToolError(LIVING_EDIT_REFUSAL);

          const differing = new Set<string>(a.preview.differing.map((d) => d.field));
          const chosen = new Map<MergeField, 'keep' | 'merge'>();
          for (const d of decisionList) {
            if (!differing.has(d.field)) throw new McpToolError(`Decision for "${d.field}", which does not differ between the two people. Fields that differ: ${[...differing].join(', ') || 'none'}.`);
            if (chosen.has(d.field)) throw new McpToolError(`Two decisions for "${d.field}".`);
            chosen.set(d.field, d.keep);
          }
          const missing = [...differing].filter((f) => !chosen.has(f as MergeField));
          if (missing.length > 0) throw new McpToolError(`Missing decisions for: ${missing.join(', ')}. Give {field, keep: "keep"|"merge"} for each.`);

          const now = new Date().toISOString();
          const batch = await startBatch(tx, {
            kind: 'merge', createdBy: caller.userId, tokenId: caller.tokenId, createdAt: now,
            summary: `merge_people: ${input.merge_id} into ${input.keep_id}`,
          });
          const applied = await applyMerge(tx, a, chosen, now);
          await recordItems(tx, batch.id, applied.items);
          return { batchId: batch.id, keepId: input.keep_id, mergedId: input.merge_id, moved: { repointed: applied.repointed, duplicatesDropped: applied.deduped } };
        },
      });
      if (replayed) return result;

      // Derived tables, outside the transaction.
      let note: string | undefined;
      try {
        await rebuildClosureTable(db);
        await db.run(sql`DELETE FROM person_summary WHERE person_id = ${input.merge_id}`);
        await refreshRelatedSummaries(db, input.keep_id);
      } catch (err) {
        console.error('[mcp:merge_people] derived tables', err);
        note = 'Merged, but the derived tables could not be rebuilt; run a tree rebuild in Ancstra.';
      }
      revalidatePersonCaches(fam.familyId, [input.keep_id, input.merge_id]);
      revalidateTag('dashboard-stats', 'max');
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'persons_merged',
        entityType: 'person',
        entityId: input.keep_id,
        summary: 'Merged a duplicate person into another through the Claude connector',
        metadata: {
          via: 'mcp', tokenId: caller.tokenId, batchId: result.batchId, mergedPersonId: input.merge_id,
          repointed: result.moved.repointed, duplicatesDropped: result.moved.duplicatesDropped,
        },
      });
      return note ? { ...result, note } : result;
    }),
  );
}
