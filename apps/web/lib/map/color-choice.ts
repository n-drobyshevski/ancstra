/** Which colors the map opens with. */
import { COLOR_MODES, type ColorMode } from './coloring';

/** `none`: one color for all pins. */
export const COLOR_CHOICES = ['none', ...COLOR_MODES] as const;
export type ColorChoice = (typeof COLOR_CHOICES)[number];

/** Says the most of the modes that need nothing set up. */
export const DEFAULT_COLOR: ColorMode = 'surname';

export interface RememberedColor {
  choice: ColorChoice | null;
  /** Whose lines the branch colors were last. May belong to another tree. */
  root: string | null;
}

/**
 * The link decides, then this browser's last choice. Branch colors that are
 * only remembered need a person of this tree to be seen from; without one the
 * map would open in a single color.
 */
export function colorModeOf(inLink: ColorChoice | null, remembered: ColorChoice | null, hasRoot: boolean): ColorMode | null {
  const choice = inLink ?? (remembered === 'branch' && !hasRoot ? null : remembered) ?? DEFAULT_COLOR;
  return choice === 'none' ? null : choice;
}

const KEY_CHOICE = 'ancstra-map-color';
const KEY_ROOT = 'ancstra-map-color-root';

export function readRememberedColor(): RememberedColor {
  try {
    const choice = window.localStorage.getItem(KEY_CHOICE);
    return {
      choice: COLOR_CHOICES.find((c) => c === choice) ?? null,
      root: window.localStorage.getItem(KEY_ROOT) || null,
    };
  } catch {
    return { choice: null, root: null };
  }
}

export function rememberColor({ choice, root }: Partial<RememberedColor>): void {
  try {
    if (choice) window.localStorage.setItem(KEY_CHOICE, choice);
    if (root) window.localStorage.setItem(KEY_ROOT, root);
  } catch {
    // Private browsing: the choice lasts as long as the link.
  }
}
