import { inArray } from 'drizzle-orm';
import { researchItems } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import type { Confidence, SourceKind } from '@ancstra/db/vocab';
import { compareFactValues } from '../facts/conflict-rules';

/**
 * Evidence rules shared by the connector and the app: does a quote occur in
 * its source, how many independent sources stand behind a fact, and how
 * confident may that fact be.
 *
 * Nothing here writes. Confidence is never changed automatically; a fact
 * that claims more than its sources allow only produces a warning.
 */

/** Every whitespace run (spaces, newlines, tabs, NBSP and other Unicode spaces) becomes one space; ends are trimmed. */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Does `quote` occur in `fullText`? Whitespace is collapsed on both sides and
 * nothing else is normalised: case, punctuation and letters must match.
 */
export function quoteOccursIn(quote: string, fullText: string | null | undefined): boolean {
  const q = collapseWhitespace(quote);
  if (q === '' || !fullText) return false;
  return collapseWhitespace(fullText).includes(q);
}

export interface EvidenceItem {
  id: string;
  sourceKind: SourceKind | null;
  derivedFromItemId: string | null;
}

export interface EvidenceFact {
  id: string;
  factType: string;
  factValue: string;
  researchItemId: string | null;
  confidence: string;
  /** false = rejected: it supports nothing. */
  accepted?: boolean | number | null;
}

/** The item at the end of a derived_from chain. A cycle ends at the item where it closes. */
export function rootOfItem(items: Map<string, EvidenceItem>, id: string): string {
  const seen = new Set<string>();
  let current = id;
  while (!seen.has(current)) {
    seen.add(current);
    const next = items.get(current)?.derivedFromItemId;
    if (!next) return current;
    current = next;
  }
  return current;
}

export interface Support {
  /** Distinct documents (reprints of one document count once) among the facts that agree with this one. */
  independentSources: number;
  /** Of those, documents with at least one primary item. */
  primary: number;
  /** Documents whose best item is derivative, an unknown kind included. */
  derivative: number;
  /** Documents that are only authored narratives. */
  authored: number;
}

/**
 * The independent sources behind `fact`: every other non-rejected fact of the
 * same type whose value is the same as or compatible with it ("1903" and
 * "abt 1903"), grouped by document. Items linked by derived_from share one
 * document. A document counts as primary when any of its items is primary,
 * else as derivative when any is derivative or of unknown kind, else as
 * authored. Facts without a source support nothing.
 */
export function analyzeSupport(fact: EvidenceFact, siblings: EvidenceFact[], items: Map<string, EvidenceItem>): Support {
  const rank = { primary: 3, derivative: 2, authored: 1 } as const;
  const best = new Map<string, keyof typeof rank>();
  for (const other of siblings) {
    if (other.factType !== fact.factType || other.accepted === false || other.accepted === 0) continue;
    if (other.id !== fact.id && compareFactValues(fact.factType, fact.factValue, other.factValue) === 'conflict') continue;
    if (!other.researchItemId) continue;
    const root = rootOfItem(items, other.researchItemId);
    const kind: keyof typeof rank = items.get(other.researchItemId)?.sourceKind ?? 'derivative';
    const known = best.get(root);
    if (!known || rank[kind] > rank[known]) best.set(root, kind);
  }
  const kinds = [...best.values()];
  return {
    independentSources: kinds.length,
    primary: kinds.filter((k) => k === 'primary').length,
    derivative: kinds.filter((k) => k === 'derivative').length,
    authored: kinds.filter((k) => k === 'authored').length,
  };
}

/**
 * The CONFIDENCE_BANDS rule: `high` is corroborated by two or more
 * independent derivative sources, or by one primary source. An unknown
 * source kind counts as derivative; a purely authored narrative supports
 * `medium` at most. Returns why a fact's confidence is too high, or null.
 */
export function confidenceWarning(confidence: Confidence | string, support: Support): string | null {
  if (confidence !== 'high') return null;
  if (support.primary >= 1 || support.derivative >= 2) return null;
  if (support.independentSources === 0) return 'Confidence is high but no source supports this value.';
  if (support.derivative === 1 && support.authored === 0) {
    return 'Confidence is high but only one derivative source supports it; high needs one primary source or two independent derivative sources.';
  }
  return 'Confidence is high but the sources do not allow it; high needs one primary source or two independent derivative sources (authored narratives do not count).';
}

/** Load the given items and every item their derived_from chains lead to. */
export async function loadEvidenceItems(db: Database, ids: string[]): Promise<Map<string, EvidenceItem>> {
  const items = new Map<string, EvidenceItem>();
  let pending = [...new Set(ids)];
  while (pending.length > 0) {
    const rows = await db
      .select({ id: researchItems.id, sourceKind: researchItems.sourceKind, derivedFromItemId: researchItems.derivedFromItemId })
      .from(researchItems)
      .where(inArray(researchItems.id, pending))
      .all();
    for (const r of rows) items.set(r.id, r);
    pending = [...new Set(rows.flatMap((r) => (r.derivedFromItemId && !items.has(r.derivedFromItemId) ? [r.derivedFromItemId] : [])))];
  }
  return items;
}

/** Would pointing `itemId` at `derivedFromId` close a loop (or point at itself)? */
export async function wouldCycle(db: Database, itemId: string, derivedFromId: string): Promise<boolean> {
  if (itemId === derivedFromId) return true;
  const items = await loadEvidenceItems(db, [derivedFromId]);
  return items.has(itemId);
}
