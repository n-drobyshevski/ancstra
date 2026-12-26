import type { McpServer } from '@modelcontextprotocol/server';
import { revalidateTag } from 'next/cache';
import { researchChanged } from '@/lib/cache/research-changed';
import { layoutChanged, treeChanged } from '@/lib/live/changed';
import { z } from 'zod';
import { createFamily, logActivity, requirePermission } from '@ancstra/auth';
import { getBatch } from '@ancstra/db';
import { maskDuplicate } from '../privacy';
import { McpToolError, openFamily, requireConnectorAccess } from '../auth';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { fetchActiveMemberships } from '@/lib/auth/active-memberships';
import { runTool } from '../tool-kit';
import { idempotencyKeyArg, runIdempotent } from '../idempotency';
import { familyArg } from './shared';
import { invalidateTags } from '@/server/api/cache';
import { loadImportPrivacyLevel, rebuildAfterImport, writeGedcomImport } from '@/lib/gedcom/commit';
import {
  countTreePersons,
  findImportDuplicates,
  importHash,
  importWarnings,
  parseGedcomForImport,
} from '@/lib/gedcom/import-preview';
import { MCP_GEDCOM_MAX_BYTES, MCP_GEDCOM_MAX_PEOPLE } from '@/lib/gedcom/limits';
import { loadUndoableBatch, undoBatch, UndoRefused } from '@/lib/changes/undo-batch';

const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false } as const;

export function registerTreeEditTools(server: McpServer) {
  server.registerTool(
    'create_family',
    {
      title: 'Create a new family tree',
      description:
        'Create a new, empty family tree (a "family" in Ancstra) owned by the user. Needs a token with the tree:edit scope. Refused when the user already has a family with this name (case-insensitive); the error gives its id. Returns { familyId, name }; pass familyId as `family` to later calls.',
      inputSchema: z.object({
        name: z.string().trim().min(1).max(100).describe('Name of the new family tree.'),
      }),
      annotations: WRITES,
    },
    runTool('create_family', async (input, { centralDb, caller }) => {
      await requireConnectorAccess(centralDb, caller, TREE_EDIT_SCOPE);
      const name = input.name.trim();
      const memberships = await fetchActiveMemberships(centralDb, caller.userId);
      const same = memberships.find((m) => m.familyName.trim().toLowerCase() === name.toLowerCase());
      if (same) throw new McpToolError(`You already have a family named "${same.familyName}" (id ${same.familyId}). Use it, or pick another name.`);

      const { familyId } = await createFamily(centralDb, { name, ownerId: caller.userId });

      invalidateTags(['platform-users', 'platform-families', 'platform-counts', `platform-user:${caller.userId}`]);
      await logActivity(centralDb, {
        familyId,
        userId: caller.userId,
        action: 'family_created',
        entityType: 'family',
        entityId: familyId,
        summary: `Created family "${name}"`,
        metadata: { via: 'mcp', tokenId: caller.tokenId },
      });
      return { familyId, name };
    }),
  );

  server.registerTool(
    'import_gedcom',
    {
      title: 'Import a GEDCOM file into the tree',
      description:
        `Import a GEDCOM file into a family tree in two steps. mode "preview" writes nothing and returns counts, warnings, probable duplicates with people already in the tree (living people as ids only) and a hash. mode "commit" needs that hash from a preview of the same text for the same family; any change to the text or a different family is refused. A tree that already has people is refused unless allow_non_empty is true. People added to a non-empty tree are marked unconfirmed. GEDCOM source records are not imported. Limits: ${MCP_GEDCOM_MAX_BYTES / 1024 / 1024} MB of text and ${MCP_GEDCOM_MAX_PEOPLE} people per file. The import is one change batch, returned as batchId; undo_batch takes it back. Needs a token with the tree:edit scope and an owner or admin role.`,
      inputSchema: z.object({
        family: familyArg,
        text: z.string().min(1).describe('The full GEDCOM text.'),
        mode: z.enum(['preview', 'commit']),
        hash: z.string().optional().describe('The hash from the preview of this exact text. Required for commit.'),
        allow_non_empty: z.boolean().optional().describe('Allow importing into a tree that already has people.'),
        idempotency_key: z.string().min(1).max(200).optional().describe(idempotencyKeyArg.description),
      }),
      annotations: WRITES,
    },
    runTool('import_gedcom', async (input, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'gedcom:import', TREE_EDIT_SCOPE);

      const bytes = Buffer.byteLength(input.text, 'utf8');
      if (bytes > MCP_GEDCOM_MAX_BYTES) {
        throw new McpToolError(`The GEDCOM text is ${(bytes / 1024 / 1024).toFixed(1)} MB; the connector accepts at most ${MCP_GEDCOM_MAX_BYTES / 1024 / 1024} MB. Import larger files in Ancstra.`);
      }
      let data;
      try {
        data = parseGedcomForImport(input.text);
      } catch {
        throw new McpToolError('The text could not be read as GEDCOM.');
      }
      if (data.persons.length === 0) throw new McpToolError('The GEDCOM text contains no people (INDI records).');
      if (data.persons.length > MCP_GEDCOM_MAX_PEOPLE) {
        throw new McpToolError(`The file has ${data.persons.length} people; the connector imports at most ${MCP_GEDCOM_MAX_PEOPLE} per file. Import larger files in Ancstra.`);
      }
      const counts = { people: data.persons.length, families: data.families.length, events: data.events.length };
      const hash = importHash(fam.familyId, input.text);

      if (input.mode === 'preview') {
        const existing = await countTreePersons(fam.db);
        const dup = await findImportDuplicates(fam.db, data);
        const warnings = importWarnings(data);
        if (dup.truncated) warnings.push('The duplicate check was cut short because the tree is large; some duplicates may be missing.');
        return {
          family: fam.familyName,
          counts,
          existingPeopleInTree: existing,
          requiresAllowNonEmpty: existing > 0,
          ...(existing > 0 ? { willBeUnconfirmed: true } : {}),
          warnings,
          probableDuplicates: {
            total: dup.total,
            listed: dup.duplicates.map((d) => ({ gedcomRef: d.xref, gedcomName: d.fileName, ...maskDuplicate(d.match) })),
          },
          hash,
        };
      }

      if (!input.hash) throw new McpToolError('commit needs the hash from a preview of this text. Run mode "preview" first.');
      if (input.hash !== hash) {
        throw new McpToolError('The hash does not match this text and family. Preview this exact text for this family again, then commit with the new hash.');
      }

      const privacyLevel = await loadImportPrivacyLevel(centralDb, fam.familyId);
      const { result, replayed } = await runIdempotent({
        db: fam.db,
        userId: caller.userId,
        tool: 'import_gedcom',
        key: input.idempotency_key,
        request: { family: fam.familyId, hash, allow_non_empty: input.allow_non_empty ?? false },
        write: async (tx) => {
          if (!input.allow_non_empty && (await countTreePersons(tx)) > 0) {
            throw new McpToolError('The tree already has people. Preview shows requiresAllowNonEmpty; pass allow_non_empty: true to import into it anyway.');
          }
          const written = await writeGedcomImport(tx, data, { userId: caller.userId, privacyLevel, tokenId: caller.tokenId, markUnlinked: true });
          return {
            batchId: written.batchId,
            counts: { people: written.counts.persons, families: written.counts.families, events: written.counts.events },
            ...(written.counts.unconfirmed > 0 ? { unconfirmed: written.counts.unconfirmed } : {}),
          };
        },
      });

      if (replayed) return result;

      const rebuilt = await rebuildAfterImport(fam.db, 'mcp/import_gedcom');
      invalidateTags(['dashboard', 'dashboard-stats', 'activity']);
      treeChanged(fam.familyId);
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'gedcom_imported',
        entityType: 'import',
        entityId: result.batchId,
        summary: `Imported GEDCOM file (${result.counts.people} people, ${result.counts.families} families)`,
        metadata: {
          persons: result.counts.people,
          families: result.counts.families,
          events: result.counts.events,
          via: 'mcp',
          tokenId: caller.tokenId,
          batchId: result.batchId,
        },
      });
      return rebuilt ? result : { ...result, note: 'Imported, but the derived tables could not be rebuilt; run a tree rebuild in Ancstra.' };
    }),
  );

  server.registerTool(
    'undo_batch',
    {
      title: 'Undo a change batch',
      description:
        'Take back one batch the connector made, by its batchId: an import, a promotion, an update_person edit, an accepted relationship, a merge, a photo or a layout change. Added people and families leave the tree (soft delete) and relatives get their earlier families back; an edit gets its old values back; an accepted relationship leaves the tree and its proposal is open again; a merged person returns; a photo is deleted; cards go back, except those someone changed since. Refused with the reasons, and nothing changed, when something in the batch was edited since or something outside it now depends on it. A batch can be undone once. Needs the tree:edit scope and an owner or admin role; for a layout, an editor role.',
      inputSchema: z.object({
        family: familyArg,
        batch_id: z.string().min(1),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    runTool('undo_batch', async (input, { centralDb, caller }) => {
      // The batch kind picks the permissions that match the UI path. Editors may
      // undo a layout change; about any other batch they learn nothing.
      const fam = await openFamily(centralDb, caller, input.family, 'person:edit', TREE_EDIT_SCOPE);
      if ((await getBatch(fam.db, input.batch_id))?.kind !== 'layout') requirePermission(fam.role, 'person:delete');
      let outcome;
      try {
        const batch = await loadUndoableBatch(fam.db, input.batch_id);
        if (batch.kind === 'gedcom_import') requirePermission(fam.role, 'gedcom:import');
        if (batch.kind === 'person_update' || batch.kind === 'merge') requirePermission(fam.role, 'person:edit');
        if (batch.kind === 'photo_add') requirePermission(fam.role, 'media:delete');
        outcome = await undoBatch(fam.db, input.batch_id, { userId: caller.userId, tokenId: caller.tokenId });
      } catch (err) {
        if (err instanceof UndoRefused) throw new McpToolError(err.message);
        throw err;
      }
      if (!outcome.undone) {
        throw new McpToolError(`Not undone; nothing was changed. ${outcome.blockers.join(' ')}`);
      }

      const { layout } = outcome;
      if (layout) {
        layoutChanged(fam.familyId, layout.id);
        await logActivity(centralDb, {
          familyId: fam.familyId,
          userId: caller.userId,
          action: 'tree_layout_updated',
          entityType: 'tree_layout',
          entityId: layout.id,
          summary: `Undid a change to the tree layout “${layout.name}”`,
          metadata: { name: layout.name, via: 'mcp', tokenId: caller.tokenId, batchId: input.batch_id, undoBatchId: outcome.undoBatchId },
        });
        return { undone: true, batchId: input.batch_id, undoBatchId: outcome.undoBatchId, restoredCards: outcome.restored, keptAsChangedSince: layout.keptAsChangedSince };
      }

      treeChanged(fam.familyId);
      // The factsheet of a promotion or an accepted relationship is open again.
      researchChanged();
      revalidateTag('persons-list', 'max');
      revalidateTag('dashboard-stats', 'max');
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'batch_undone',
        entityType: 'change_batch',
        entityId: input.batch_id,
        summary: `Undid a change batch (${outcome.removed.persons} people, ${outcome.removed.families} families removed)`,
        metadata: {
          via: 'mcp',
          tokenId: caller.tokenId,
          batchId: input.batch_id,
          undoBatchId: outcome.undoBatchId,
          persons: outcome.removed.persons,
          families: outcome.removed.families,
        },
      });
      return { undone: true, batchId: input.batch_id, undoBatchId: outcome.undoBatchId, removed: outcome.removed };
    }),
  );
}
