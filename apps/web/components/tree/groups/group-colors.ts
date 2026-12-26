import { TREE_GROUP_COLORS, type TreeGroupColor } from '@ancstra/db/vocab';
import type { ColorTone } from '@/lib/tree/coloring';

export const GROUP_COLORS: readonly TreeGroupColor[] = TREE_GROUP_COLORS;

/** The hue of a palette key, as a CSS variable reference (light and dark values live in globals.css). */
export const groupHue = (color: string) => `var(--group-${color})`;

/** How a card in this colour looks. The share of the hue is set per theme, so that text on it stays readable. */
export const cardTone = (color: TreeGroupColor): ColorTone => ({
  bg: `color-mix(in oklab, ${groupHue(color)} var(--card-color-mix), var(--card))`,
  border: groupHue(color),
});
