import { z } from 'zod/v3';
import { createPersonSchema } from '@/lib/validation';

/** Cache tags invalidated after any person mutation. */
export const PERSON_MUTATION_TAGS = ['persons', 'tree-data', 'dashboard'] as const;

/**
 * Base person schema extended with relation-context fields used by
 * both the tRPC `createRelated` procedure and the `createRelatedPerson`
 * form action.
 */
export const createRelatedPersonSchema = createPersonSchema.extend({
  relation: z.string().nullable().optional(),
  ofPersonId: z.string().nullable().optional(),
  /** Father/mother only: siblings who get the same new parent. Default: all
   *  who have no parents yet. */
  siblingIds: z.array(z.string()).optional(),
});

/** The same data posted by a plain HTML form, where every value is text. */
export const createRelatedPersonFormSchema = createRelatedPersonSchema.extend({
  /** A switch posts "on", or nothing when it is off. */
  isLiving: z.preprocess((v) => v === 'on' || v === 'true' || v === true, z.boolean()),
  /** Comma-separated, so that "nobody" is an empty value and not a missing one. */
  siblingIds: z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v),
    z.array(z.string()).optional(),
  ),
});
