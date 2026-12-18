import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { logActivity } from '@ancstra/auth';
import { createdItems, recordItems, refreshSummary, startBatch, withFamilyTransaction, type BatchItem } from '@ancstra/db';
import { McpToolError, openFamily } from '../auth';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { runTool } from '../tool-kit';
import { familyArg } from './shared';
import { assemblePersonDetail } from '@/lib/queries';
import { applyPersonUpdate } from '@/lib/persons/update-person';

const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false } as const;

export const LIVING_EDIT_REFUSAL =
  'This person may be living. Changing a living person needs user_named_person: true, and only when the user explicitly named this person in this conversation.';

export function revalidatePersonCaches(personIds: readonly string[]) {
  for (const id of personIds) revalidateTag(`person-${id}`, 'max');
  revalidateTag('persons', { expire: 0 });
  revalidateTag('persons-list', 'max');
  revalidateTag('tree-data', { expire: 0 });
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
      revalidatePersonCaches([input.person_id]);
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
