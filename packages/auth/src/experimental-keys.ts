/**
 * Experimental and preview feature keys, plus the pure helpers around them.
 * Kept apart from ./experimental, which queries the database, so client
 * components can import these without shipping drizzle-orm and the central
 * schema to the browser.
 */
export type ExperimentalFeatureKey =
  | 'biography'
  | 'researchChat'
  | 'historicalContext'
  | 'claudeConnector'
  | 'liveEditing';

export const EXPERIMENTAL_FEATURE_KEYS = [
  'biography',
  'researchChat',
  'historicalContext',
  'claudeConnector',
  'liveEditing',
] as const satisfies readonly ExperimentalFeatureKey[];

/**
 * Preview features: whole areas of the app that work but are not finished
 * (the research workspace, inbox, factsheets and threads). Unlike the
 * experimental AI features above they are not tied to the platform policy
 * or the Labs master switch: each user turns them on themselves, and they
 * are OFF until they do. Stored in the same `experimental_features` JSON
 * as the per-feature overrides, so no schema change was needed.
 */
export type PreviewFeatureKey = 'research';

export const PREVIEW_FEATURE_KEYS = ['research'] as const satisfies readonly PreviewFeatureKey[];

export interface ResolvedExperimentalState {
  policyAllowsUsers: boolean;
  masterEnabled: boolean;
  perFeature: Record<ExperimentalFeatureKey, boolean>;
  isEnabled: (key: ExperimentalFeatureKey) => boolean;
  /** Preview areas the user has turned on (default off). */
  preview: Record<PreviewFeatureKey, boolean>;
}

/** Preview flags from the stored JSON: only an explicit `true` turns one on. */
export function parsePreviewFlags(raw: string | null | undefined): Record<PreviewFeatureKey, boolean> {
  const out = { research: false } as Record<PreviewFeatureKey, boolean>;
  if (!raw) return out;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return out;
    for (const key of PREVIEW_FEATURE_KEYS) {
      out[key] = (parsed as Record<string, unknown>)[key] === true;
    }
  } catch {
    // Malformed JSON: everything stays off.
  }
  return out;
}
