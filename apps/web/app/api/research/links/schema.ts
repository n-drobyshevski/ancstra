import { z } from 'zod/v3';
import { validateUrlTemplate } from '@ancstra/research/links';

export const REGIONS = ['by-lt', 'ru-ua', 'pl', 'global', 'web'] as const;
export const CATEGORIES = [
  'nobility', 'vital', 'military', 'repression', 'archives',
  'trees', 'cemeteries', 'jewish', 'forum', 'web',
] as const;

const urlTemplate = z
  .string()
  .trim()
  .max(2000)
  .superRefine((val, ctx) => {
    const err = validateUrlTemplate(val);
    if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, message: err });
  });

export const createLinkSchema = z.object({
  name: z.string().trim().min(1).max(120),
  urlTemplate,
  region: z.enum(REGIONS).default('web'),
  category: z.enum(CATEGORIES).default('web'),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const updateLinkSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    urlTemplate,
    region: z.enum(REGIONS),
    category: z.enum(CATEGORIES),
    notes: z.string().trim().max(500).nullable(),
  })
  .partial();
