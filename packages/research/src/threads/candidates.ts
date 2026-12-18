import { and, asc, eq, inArray } from 'drizzle-orm';
import { factsheets, researchFacts, threadCandidates, researchThreads } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { CANDIDATE_STATUSES, CANDIDATE_ROLES, type CandidateRole, type CandidateStatus } from '@ancstra/db/vocab';
import { isMultiValuedType, compareFactValues } from '../facts/conflict-rules';
import { analyzeSupport, loadEvidenceItems } from '../evidence';
import { pickFact, resolveSex } from '../facts/name-from-facts';
import { checkParentChild, checkSpouses, type DateCheck, type PersonDates } from './candidate-checks';
import { recordEvent } from './events';

/**
 * Candidates of a research thread: factsheets that might fill a role (parent,
 * spouse, …) for the thread's target. Rows are never deleted. A rejected row
 * keeps its reason, and bringing it back needs a new reason.
 */

export interface CandidateItem {
  factsheetId: string;
  status: CandidateStatus;
  reason?: string | null;
}

export interface CandidateRow {
  id: string;
  threadId: string;
  factsheetId: string;
  role: CandidateRole;
  status: CandidateStatus;
  reason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlannedCandidateChange {
  factsheetId: string;
  /** null = a new candidate. */
  before: { status: CandidateStatus; reason: string | null } | null;
  after: { status: CandidateStatus; reason: string | null };
}

export async function listCandidates(db: Database, threadId: string, role?: CandidateRole): Promise<CandidateRow[]> {
  const where = role ? and(eq(threadCandidates.threadId, threadId), eq(threadCandidates.role, role)) : eq(threadCandidates.threadId, threadId);
  const rows = await db.select().from(threadCandidates).where(where).orderBy(asc(threadCandidates.createdAt), asc(threadCandidates.id)).all();
  return rows as CandidateRow[];
}

/**
 * Check a batch of candidate changes against the thread's current candidates.
 * Returns every problem (prefixed `candidates[i]`) or the changes to apply.
 * Entries that change nothing are left out of `changes`.
 */
export async function planCandidateChanges(
  db: Database,
  threadId: string,
  role: CandidateRole,
  items: CandidateItem[],
): Promise<{ errors: string[]; changes: PlannedCandidateChange[] }> {
  const errors: string[] = [];
  const changes: PlannedCandidateChange[] = [];
  const existing = new Map((await listCandidates(db, threadId, role)).map((c) => [c.factsheetId, c]));
  const found = items.length
    ? await db.select({ id: factsheets.id }).from(factsheets).where(inArray(factsheets.id, items.map((i) => i.factsheetId))).all()
    : [];
  const sheetIds = new Set(found.map((f) => f.id));
  const seen = new Map<string, number>();

  items.forEach((item, i) => {
    const at = `candidates[${i}]`;
    if (!sheetIds.has(item.factsheetId)) {
      errors.push(`${at}.factsheet_id: no factsheet ${item.factsheetId}.`);
      return;
    }
    if (seen.has(item.factsheetId)) {
      errors.push(`${at}.factsheet_id: ${item.factsheetId} is already set by candidates[${seen.get(item.factsheetId)}]; give each factsheet once.`);
      return;
    }
    seen.set(item.factsheetId, i);
    if (!(CANDIDATE_STATUSES as readonly string[]).includes(item.status)) {
      errors.push(`${at}.status: must be one of ${CANDIDATE_STATUSES.join(', ')}.`);
      return;
    }
    const reason = item.reason?.trim() || null;
    const before = existing.get(item.factsheetId);
    if (item.status === 'rejected' && !reason) {
      errors.push(`${at}.reason: required to reject a candidate; say why it is ruled out.`);
      return;
    }
    if (before?.status === 'rejected' && item.status !== 'rejected' && !reason) {
      errors.push(`${at}.reason: ${item.factsheetId} was rejected (${before.reason}); say why it is back in play.`);
      return;
    }
    // A reason that is not asked for is kept when the status stays; otherwise the old one stays.
    const nextReason = reason ?? before?.reason ?? null;
    if (before && before.status === item.status && nextReason === before.reason) return; // nothing changes
    changes.push({
      factsheetId: item.factsheetId,
      before: before ? { status: before.status, reason: before.reason } : null,
      after: { status: item.status, reason: nextReason },
    });
  });
  return { errors, changes };
}

/** Write planned changes and one thread event per change. Call inside a transaction. */
export async function applyCandidateChanges(
  tx: Database,
  threadId: string,
  role: CandidateRole,
  changes: PlannedCandidateChange[],
  actorId: string,
): Promise<void> {
  const now = new Date().toISOString();
  for (const c of changes) {
    if (c.before) {
      await tx
        .update(threadCandidates)
        .set({ status: c.after.status, reason: c.after.reason, updatedAt: now })
        .where(and(eq(threadCandidates.threadId, threadId), eq(threadCandidates.factsheetId, c.factsheetId), eq(threadCandidates.role, role)))
        .run();
    } else {
      await tx.insert(threadCandidates).values({
        id: crypto.randomUUID(), threadId, factsheetId: c.factsheetId, role,
        status: c.after.status, reason: c.after.reason, createdAt: now, updatedAt: now,
      }).run();
    }
    await recordEvent(tx, {
      threadId,
      eventType: 'note_added',
      actorId,
      factsheetId: c.factsheetId,
      reason: c.after.reason ?? undefined,
      payload: { via: 'mcp', kind: 'candidate_set', role, from: c.before?.status ?? null, to: c.after.status },
    });
  }
}

export async function threadExists(db: Database, threadId: string) {
  return (await db.select({ id: researchThreads.id }).from(researchThreads).where(eq(researchThreads.id, threadId)).get()) !== undefined;
}

// ------------------------------------------------------------ comparison

export interface FactLike {
  id?: string;
  factType: string;
  factValue: string;
  confidence?: string | null;
  accepted?: number | boolean | null;
}

/** What a target (a factsheet or a tree person who is not living) contributes to a comparison. */
export interface TargetData {
  facts: FactLike[];
  dates: PersonDates;
}

export function datesFromFacts(facts: FactLike[]): PersonDates {
  const live = facts.filter((f) => f.accepted !== false && f.accepted !== 0);
  return {
    sex: resolveSex(live),
    birth: pickFact(live, 'birth_date')?.factValue ?? null,
    death: pickFact(live, 'death_date')?.factValue ?? null,
    marriages: [...new Set(live.filter((f) => f.factType === 'marriage_date').map((f) => f.factValue))],
  };
}

export interface CandidateComparison {
  factsheetId: string;
  title: string;
  factsheetStatus: string;
  status: CandidateStatus;
  reason: string | null;
  facts: Array<{ id: string; type: string; value: string; confidence: string; sourceIds: string[]; independentSources: number; quote: string | null }>;
  contradictions: Array<{ type: string; candidate: { factId: string; value: string }; target: { factId?: string; value: string } }>;
  dateChecks: DateCheck[];
}

/** Fact types that name a relative or can have several values; never compared as a contradiction. */
const NOT_COMPARED = new Set(['parent_name', 'spouse_name', 'marriage_date', 'marriage_place']);

/**
 * One comparison table per candidate of a role: facts with sources and
 * independent-source counts, contradictions with the target (only for
 * `same_person`: facts of two different people do not contradict each other),
 * and date checks (parent, child, spouse). A missing target gives only
 * `unknown` checks. Candidates are ordered as they were added; nothing is
 * ranked or chosen.
 */
export async function compareCandidates(
  db: Database,
  threadId: string,
  role: CandidateRole,
  target: TargetData | null,
): Promise<CandidateComparison[]> {
  const rows = await listCandidates(db, threadId, role);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.factsheetId);
  const sheets = await db.select({ id: factsheets.id, title: factsheets.title, status: factsheets.status }).from(factsheets).where(inArray(factsheets.id, ids)).all();
  const sheetById = new Map(sheets.map((s) => [s.id, s]));
  const allFacts = await db.select().from(researchFacts).where(inArray(researchFacts.factsheetId, ids)).orderBy(asc(researchFacts.factType), asc(researchFacts.id)).all();
  const items = await loadEvidenceItems(db, allFacts.flatMap((f) => (f.researchItemId ? [f.researchItemId] : [])));
  const emptyTarget: PersonDates = { sex: 'U', birth: null, death: null, marriages: [] };

  return rows.map((row) => {
    const own = allFacts.filter((f) => f.factsheetId === row.factsheetId && f.accepted !== false);
    const dates = datesFromFacts(own);
    const contradictions: CandidateComparison['contradictions'] = [];
    if (role === 'same_person' && target) {
      for (const c of own) {
        if (isMultiValuedType(c.factType) || NOT_COMPARED.has(c.factType)) continue;
        for (const t of target.facts) {
          if (t.factType !== c.factType || t.accepted === false || t.accepted === 0) continue;
          if (compareFactValues(c.factType, c.factValue, t.factValue) === 'conflict') {
            contradictions.push({ type: c.factType, candidate: { factId: c.id, value: c.factValue }, target: { ...(t.id ? { factId: t.id } : {}), value: t.factValue } });
          }
        }
      }
    }
    const td = target?.dates ?? emptyTarget;
    const dateChecks =
      role === 'parent' ? checkParentChild(dates, td)
      : role === 'child' ? checkParentChild(td, dates)
      : role === 'spouse' ? checkSpouses(dates, td)
      : [];
    const withTarget = target ? dateChecks : dateChecks.map((c) => ({ ...c, verdict: 'unknown' as const, detail: 'The target\'s data is not available.' }));
    return {
      factsheetId: row.factsheetId,
      title: sheetById.get(row.factsheetId)?.title ?? row.factsheetId,
      factsheetStatus: sheetById.get(row.factsheetId)?.status ?? 'unknown',
      status: row.status,
      reason: row.reason,
      facts: own.map((f) => ({
        id: f.id, type: f.factType, value: f.factValue, confidence: f.confidence,
        sourceIds: f.researchItemId ? [f.researchItemId] : [],
        independentSources: analyzeSupport(f, own, items).independentSources,
        quote: f.quote,
      })),
      contradictions,
      dateChecks: withTarget,
    };
  });
}

export { CANDIDATE_ROLES };
