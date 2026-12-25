import { z } from 'zod/v3';
import { createPersonSchema } from '@/lib/validation';

/** Cache tags invalidated after any person mutation, besides what `treeChanged` expires. */
export const PERSON_MUTATION_TAGS = ['dashboard'] as const;

/**
 * Base person schema extended with relation-context fields used by
 * both the tRPC `createRelated` procedure and the `createRelatedPerson`
 * form action.
 */
export const createRelatedPersonSchema = createPersonSchema.extend({
  // The form action receives FormData, where a boolean arrives as the string
  // "true"/"false" (or a checkbox's "on"). Accept those next to real booleans
  // so the tRPC procedure and the form action share one schema.
  isLiving: z.preprocess(
    (v) => (typeof v === 'string' ? v === 'true' || v === 'on' : v),
    z.boolean(),
  ),
  relation: z.string().nullable().optional(),
  ofPersonId: z.string().nullable().optional(),
});
