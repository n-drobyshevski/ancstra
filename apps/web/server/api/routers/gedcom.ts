import { z } from 'zod';
import { events, persons, centralSchema, withFamilyTransaction } from '@ancstra/db';
import { eq, isNull, sql } from 'drizzle-orm';
import { createTRPCRouter, protectedProcedure } from '../trpc';
import { getTreeData } from '@/lib/queries';
import { serializeToGedcom, type ExportMode } from '@/lib/gedcom/serialize';
import { loadPersonNotes } from '@/lib/gedcom/load-notes';
import { parseGedcomFile } from '@/lib/gedcom/parse';
import { mapGedcomToImport } from '@/lib/gedcom/mapper';
import { logActivity, isPresumablyLiving, type ActivityAction } from '@ancstra/auth';
import { invalidateTags } from '../cache';
import { treeChanged } from '@/lib/live/changed';
import { loadImportPrivacyLevel, rebuildAfterImport, writeGedcomImport } from '@/lib/gedcom/commit';

const base64GedcomInput = z.object({
  gedcomBase64: z.string().min(1),
  filename: z.string().optional(),
});

export const gedcomRouter = createTRPCRouter({
  /** How many people an export holds, counted as `getTreeData` selects them. */
  exportStats: protectedProcedure
    .meta({ permission: 'gedcom:export' })
    .query(async ({ ctx }) => {
      const [row] = await ctx.familyDb!.all<{ total: number; living: number }>(sql`
        SELECT COUNT(*) AS total, COALESCE(SUM(ps.is_living), 0) AS living
        FROM person_summary ps
        WHERE NOT EXISTS (
          SELECT 1 FROM persons p
          WHERE p.id = ps.person_id AND (p.deleted_at IS NOT NULL OR p.ruled_out_at IS NOT NULL)
        )
      `);
      return { total: Number(row?.total ?? 0), living: Number(row?.living ?? 0) };
    }),

  export: protectedProcedure
    .meta({ permission: 'gedcom:export' })
    .input(
      z
        .object({ mode: z.enum(['full', 'shareable']).optional() })
        .optional(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.familyDb!;

      // Read family-scoped defaults: mode fallback + living-person threshold.
      // The router owns this logic so the serialize helpers stay decoupled
      // from auth — they receive a precomputed `presumedLivingIds` set.
      const family = await ctx.centralDb
        .select({
          defaultGedcomExportMode: centralSchema.familyRegistry.defaultGedcomExportMode,
          livingThresholdYears: centralSchema.familyRegistry.livingThresholdYears,
        })
        .from(centralSchema.familyRegistry)
        .where(eq(centralSchema.familyRegistry.id, ctx.familyId!))
        .get();

      const mode: ExportMode =
        input?.mode ?? family?.defaultGedcomExportMode ?? 'full';
      const thresholdYears = family?.livingThresholdYears ?? 100;

      const { persons: treePersons, families, childLinks } = await getTreeData(db);
      const notesByPersonId = await loadPersonNotes(db);
      const allEvents = await db.select().from(events).all();

      // In shareable mode, build the redact set once using family-scoped
      // threshold and the events table (which has dateSort numbers required
      // by `isPresumablyLiving`). In full mode, leave undefined — serializer
      // emits everything.
      let presumedLivingIds: ReadonlySet<string> | undefined;
      if (mode === 'shareable') {
        const set = new Set<string>();
        const birthByPerson = new Map<string, number | undefined>();
        const deathByPerson = new Map<string, number | undefined>();
        for (const evt of allEvents) {
          if (!evt.personId) continue;
          if (evt.eventType === 'birth' && evt.dateSort) {
            birthByPerson.set(evt.personId, evt.dateSort);
          } else if (evt.eventType === 'death' && evt.dateSort) {
            deathByPerson.set(evt.personId, evt.dateSort);
          }
        }
        for (const person of treePersons) {
          if (
            isPresumablyLiving(
              {
                isLiving: person.isLiving,
                livingSource: person.livingSource,
                birthDateSort: birthByPerson.get(person.id),
                deathDateSort: deathByPerson.get(person.id),
              },
              thresholdYears,
            )
          ) {
            set.add(person.id);
          }
        }
        presumedLivingIds = set;
      }

      const gedcomText = serializeToGedcom(
        { persons: treePersons, families, childLinks, events: allEvents, presumedLivingIds, notesByPersonId },
        mode,
      );

      const base64 = Buffer.from(gedcomText, 'utf8').toString('base64');
      return { gedcom: base64, encoding: 'base64' as const };
    }),

  previewImport: protectedProcedure
    .meta({ permission: 'gedcom:import' })
    .input(base64GedcomInput)
    .mutation(async ({ ctx, input }) => {
      const buf = Buffer.from(input.gedcomBase64, 'base64');
      const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const ast = parseGedcomFile(arrayBuffer);
      const data = mapGedcomToImport(ast);

      const db = ctx.familyDb!;
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(persons)
        .where(isNull(persons.deletedAt))
        .all();

      return {
        stats: data.stats,
        warnings: data.warnings,
        existingPersonCount: count,
      };
    }),

  commitImport: protectedProcedure
    .meta({ permission: 'gedcom:import' })
    .input(base64GedcomInput)
    .mutation(async ({ ctx, input }) => {
      const buf = Buffer.from(input.gedcomBase64, 'base64');
      const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const ast = parseGedcomFile(arrayBuffer);
      const data = mapGedcomToImport(ast);

      const db = ctx.familyDb!;
      const privacyLevel = await loadImportPrivacyLevel(ctx.centralDb, ctx.familyId!);

      await withFamilyTransaction(db, (tx) =>
        writeGedcomImport(tx, data, { userId: ctx.userId!, privacyLevel }),
      );

      const rebuilt = await rebuildAfterImport(db);

      invalidateTags(['dashboard', 'dashboard-stats', 'activity']);
      treeChanged(ctx.familyId!);

      await logActivity(ctx.centralDb, {
        familyId: ctx.familyId!,
        userId: ctx.userId!,
        action: 'gedcom_imported' as ActivityAction,
        entityType: 'import',
        summary: `Imported GEDCOM file (${data.persons.length} people, ${data.families.length} families)`,
        metadata: { persons: data.persons.length, families: data.families.length, events: data.events.length },
      });

      return {
        imported: {
          persons: data.persons.length,
          families: data.families.length,
          events: data.events.length,
        },
        rebuilt,
      };
    }),
});
