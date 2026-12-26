import type { LinkedAs } from '@ancstra/research';
import { send } from '@/components/research/shared/use-action';

interface LinkExtras {
  sourceFactId?: string | null;
  confidence?: string;
}

/** Link two factsheets; `as` is what the other one is to this one. The API takes the parent first. */
export function linkFactsheets(thisId: string, otherId: string, as: LinkedAs, extras: LinkExtras = {}) {
  const [from, to] = as === 'parent' ? [otherId, thisId] : [thisId, otherId];
  return send(`/api/research/factsheets/${from}/links`, {
    toFactsheetId: to,
    relationshipType: as === 'parent' || as === 'child' ? 'parent_child' : as,
    sourceFactId: extras.sourceFactId ?? undefined,
    // The API rates a new link itself unless a real rating is given.
    confidence: extras.confidence === 'unknown' ? undefined : extras.confidence,
  });
}
