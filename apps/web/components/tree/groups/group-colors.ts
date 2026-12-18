import { TREE_GROUP_COLORS, type TreeGroupColor } from '@ancstra/db/vocab';

export const GROUP_COLORS: readonly TreeGroupColor[] = TREE_GROUP_COLORS;

/** The hue of a palette key, as a CSS variable reference (light and dark values live in globals.css). */
export const groupHue = (color: string) => `var(--group-${color})`;
