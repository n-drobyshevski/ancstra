/**
 * The card size ("wide" / "compact") this browser used last.
 *
 * A saved tree layout keeps its own card size, because its positions are
 * spaced for it and the whole family opens the same layout. This stored value
 * is the fallback for layouts without one, and for trees with no layout yet.
 *
 * Reads are SSR-safe and tolerate a missing or sandboxed localStorage.
 */
import type { NodeStyle } from '@/components/tree/tree-utils';

const STORAGE_KEY = 'ancstra-tree-node-style';

export function readNodeStylePreference(): NodeStyle | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v === 'wide' || v === 'compact' ? v : null;
  } catch {
    return null;
  }
}

export function writeNodeStylePreference(style: NodeStyle): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, style);
  } catch {
    // localStorage may be unavailable (private mode, quota exceeded). Silent.
  }
}
