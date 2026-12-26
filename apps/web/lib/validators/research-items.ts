import { CONFIDENCE_BANDS, FACT_TYPES } from '@ancstra/db/vocab';
import { z } from 'zod';

const webAddress = z.url({ protocol: /^https?$/ }).max(2000);

/** POST /api/research/items: a page found by a search, a link, or pasted text. */
export const SaveRecordSchema = z
  .object({
    title: z.string().trim().max(500).optional(),
    url: webAddress.optional(),
    /** What the search engine showed. */
    snippet: z.string().trim().max(2000).optional(),
    /** The words of the source, copied. */
    text: z.string().trim().max(100_000).optional(),
    personId: z.string().min(1).optional(),
    /** The search it came from; goes into the person's search log as "found". */
    search: z.object({ query: z.string().trim().min(1).max(1000), sources: z.array(z.string()).max(10) }).optional(),
  })
  .refine((r) => r.url || r.text, { message: 'url or text is required' });

export type SaveRecordInput = z.infer<typeof SaveRecordSchema>;

/** PATCH /api/research/items/[id]. An empty string clears notes and text. */
export const PatchRecordSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(500).optional(),
    notes: z.string().trim().max(10_000).optional(),
    text: z.string().trim().max(100_000).optional(),
  });

/** A fact read from a saved record, about someone in the tree, on a factsheet, or not met before. */
export const RecordFactSchema = z.object({
  type: z.enum(FACT_TYPES),
  value: z.string().trim().min(1).max(500),
  quote: z.string().trim().max(5000).optional(),
  confidence: z.enum(CONFIDENCE_BANDS).default('medium'),
  about: z.union([
    z.object({ personId: z.string().min(1) }).strict(),
    z.object({ factsheetId: z.string().min(1) }).strict(),
    z.object({ newName: z.string().trim().min(1).max(200) }).strict(),
  ]),
});
export type RecordFactInput = z.infer<typeof RecordFactSchema>;
