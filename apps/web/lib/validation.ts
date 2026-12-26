import { z } from 'zod/v3';
import { TREE_GROUP_COLORS } from '@ancstra/db/vocab';
import { EDITABLE_FIELDS, MAX_DRAGGED_CARDS } from './live/protocol';

export const createPersonSchema = z.object({
  givenName: z.string().min(1, 'Given name is required'),
  surname: z.string().min(1, 'Surname is required'),
  sex: z.enum(['M', 'F', 'U']),
  birthDate: z.string().optional(),
  birthPlace: z.string().optional(),
  deathDate: z.string().optional(),
  deathPlace: z.string().optional(),
  /** Only when somebody said so; otherwise it is worked out from the dates. */
  isLiving: z.boolean().optional(),
  notes: z.string().optional(),
});

export type CreatePersonFormData = z.infer<typeof createPersonSchema>;

export const signUpSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export const updatePersonSchema = z.object({
  givenName: z.string().min(1).optional(),
  surname: z.string().min(1).optional(),
  sex: z.enum(['M', 'F', 'U']).optional(),
  birthDate: z.string().optional(),
  birthPlace: z.string().optional(),
  deathDate: z.string().optional(),
  deathPlace: z.string().optional(),
  /** null: work it out from the dates again. */
  isLiving: z.boolean().nullable().optional(),
  unconfirmed: z.boolean().optional(),
  notes: z.string().optional(),
  version: z.number().int().optional(),
  /** What the edited fields held when the editor opened them. A field changed since is a conflict (409). */
  base: z.object({
    givenName: z.string(),
    surname: z.string(),
    sex: z.enum(['M', 'F', 'U']),
    birthDate: z.string().nullable(),
    birthPlace: z.string().nullable(),
    deathDate: z.string().nullable(),
    deathPlace: z.string().nullable(),
    isLiving: z.boolean().nullable(),
    unconfirmed: z.boolean(),
    notes: z.string().nullable(),
  }).partial().optional(),
}).refine(
  ({ base: _base, ...data }) => Object.values(data).some((v) => v !== undefined),
  { message: 'At least one field must be provided' }
);

export const createFamilySchema = z.object({
  partner1Id: z.string().optional(),
  partner2Id: z.string().optional(),
  relationshipType: z.enum(['married', 'civil_union', 'domestic_partner', 'unmarried', 'unknown']).optional(),
}).refine(
  (data) => data.partner1Id || data.partner2Id,
  { message: 'At least one partner must be provided' }
);

export const createEventSchema = z.object({
  eventType: z.string().min(1, 'Event type is required'),
  dateOriginal: z.string().optional(),
  dateEndOriginal: z.string().optional(),
  placeText: z.string().optional(),
  description: z.string().optional(),
  dateModifier: z.enum(['exact', 'about', 'estimated', 'before', 'after', 'between', 'calculated', 'interpreted']).optional(),
  personId: z.string().optional(),
  familyId: z.string().optional(),
}).refine(
  (data) => data.personId || data.familyId,
  { message: 'Must have personId or familyId' }
);

export const updateEventSchema = z.object({
  eventType: z.string().min(1).optional(),
  dateOriginal: z.string().optional(),
  dateEndOriginal: z.string().optional(),
  placeText: z.string().optional(),
  description: z.string().optional(),
  dateModifier: z.enum(['exact', 'about', 'estimated', 'before', 'after', 'between', 'calculated', 'interpreted']).optional(),
}).refine(
  (data) => Object.values(data).some((v) => v !== undefined),
  { message: 'At least one field must be provided' }
);

export const updateFamilySchema = z.object({
  relationshipType: z.enum(['married', 'civil_union', 'domestic_partner', 'unmarried', 'unknown']).optional(),
  validationStatus: z.enum(['confirmed', 'proposed', 'disputed']).optional(),
  // Nullable: passing `null` explicitly clears the partner slot (used to remove
  // a single father/mother from a family without destroying the co-parent).
  partner1Id: z.string().nullable().optional(),
  partner2Id: z.string().nullable().optional(),
}).refine(
  (data) => Object.values(data).some((v) => v !== undefined),
  { message: 'At least one field must be provided' }
);

export const addChildSchema = z.object({
  personId: z.string().min(1),
  childOrder: z.number().optional(),
  relationshipToParent1: z.enum(['biological', 'adopted', 'foster', 'step', 'unknown']).optional(),
  relationshipToParent2: z.enum(['biological', 'adopted', 'foster', 'step', 'unknown']).optional(),
});

export const createLayoutSchema = z.object({
  name: z.string().min(1, 'Layout name is required'),
  layoutData: z.string().min(2, 'Layout data is required'),
  isDefault: z.boolean().optional(),
  /** Create it only if there is no default layout yet; otherwise return that one. */
  onlyFirst: z.boolean().optional(),
});

export const updateLayoutSchema = z.object({
  name: z.string().min(1).optional(),
  layoutData: z.string().min(2).optional(),
}).refine(
  (data) => Object.values(data).some((v) => v !== undefined),
  { message: 'At least one field must be provided' }
);

const layoutPointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });

/** A change merged into a saved layout: only what it names is written (see lib/tree/merge-layout.ts). */
export const patchLayoutSchema = z.object({
  positions: z.record(z.string().min(1), layoutPointSchema).optional(),
  fan: z.object({ cx: z.number().finite(), cy: z.number().finite() }).nullable().optional(),
  nodeStyle: z.enum(['wide', 'compact']).optional(),
  /** Card colours by person; null takes a colour off. */
  colors: z.record(z.string().min(1), z.enum(TREE_GROUP_COLORS).nullable()).optional(),
  /** 'fill' only adds people the layout doesn't have yet. */
  mode: z.enum(['set', 'fill']).optional(),
}).refine(
  ({ positions, fan, nodeStyle, colors }) => [positions, fan, nodeStyle, colors].some((v) => v !== undefined),
  { message: 'At least one field must be provided' }
);

export type PatchLayoutData = z.infer<typeof patchLayoutSchema>;

/** Longest name a tab may give itself on `/api/live`. */
export const MAX_CLIENT_NAME = 64;

export const presenceSchema = z.object({
  client: z.string().min(1).max(MAX_CLIENT_NAME),
  personId: z.string().min(1).max(64).nullable(),
  field: z.enum(EDITABLE_FIELDS).nullable(),
});

const coordinate = z.number().finite();
const point = z.tuple([coordinate, coordinate]);

/** The body of a post to `/api/live/motion`; see Motion in lib/live/protocol. */
export const motionSchema = z.object({
  layoutId: z.string().min(1).max(64).nullable(),
  cursor: point.nullable(),
  view: z.tuple([coordinate, coordinate, coordinate.positive(), coordinate.positive()]).nullable(),
  following: z.string().min(1).max(64).nullable(),
  drag: z.object({
    cards: z.record(z.string().min(1).max(64), point)
      .refine((cards) => Object.keys(cards).length <= MAX_DRAGGED_CARDS),
    done: z.boolean(),
  }).nullable(),
});
