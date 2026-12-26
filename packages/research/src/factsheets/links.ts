import { eq, sql } from 'drizzle-orm';
import { resolveName } from '../facts/name-from-facts';
import { nameWords, relativeNameScore } from './duplicate-check';
import { PROPOSAL_FACTSHEET_IDS } from './relationship-proposals';
import { factsheetLinks, factsheets, researchFacts } from '@ancstra/db';
import type { Database, RelationshipType } from '@ancstra/db';

export interface CreateFactsheetLinkInput {
  fromFactsheetId: string;
  toFactsheetId: string;
  relationshipType: RelationshipType;
  sourceFactId?: string;
  confidence?: 'high' | 'medium' | 'low';
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export async function createFactsheetLink(db: Database, input: CreateFactsheetLinkInput) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.insert(factsheetLinks)
    .values({
      id,
      fromFactsheetId: input.fromFactsheetId,
      toFactsheetId: input.toFactsheetId,
      relationshipType: input.relationshipType,
      sourceFactId: input.sourceFactId ?? null,
      confidence: input.confidence ?? 'medium',
      sourceHandle: input.sourceHandle ?? null,
      targetHandle: input.targetHandle ?? null,
      createdAt: now,
    })
    .run();

  return (await db.select().from(factsheetLinks).where(eq(factsheetLinks.id, id)).all())[0];
}

export async function getFactsheetLinks(db: Database, factsheetId: string) {
  return await db.select()
    .from(factsheetLinks)
    .where(
      sql`${factsheetLinks.fromFactsheetId} = ${factsheetId} OR ${factsheetLinks.toFactsheetId} = ${factsheetId}`
    )
    .all();
}

export async function deleteFactsheetLink(db: Database, linkId: string) {
  await db.delete(factsheetLinks)
    .where(eq(factsheetLinks.id, linkId))
    .run();
}

/**
 * BFS traversal to find all connected factsheets in a cluster.
 * Used for family unit promotion. A dismissed factsheet is listed but leads
 * no further: whoever is linked only through it is not part of the family.
 */
export async function getFactsheetCluster(db: Database, startId: string): Promise<string[]> {
  const visited = new Set<string>();
  const queue = [startId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    if (current !== startId) {
      const [sheet] = await db.select({ status: factsheets.status }).from(factsheets).where(eq(factsheets.id, current)).all();
      if (sheet?.status === 'dismissed') continue;
    }

    const links = await db.select()
      .from(factsheetLinks)
      .where(
        sql`${factsheetLinks.fromFactsheetId} = ${current} OR ${factsheetLinks.toFactsheetId} = ${current}`
      )
      .all();

    for (const link of links) {
      const neighbor = link.fromFactsheetId === current ? link.toFactsheetId : link.fromFactsheetId;
      if (!visited.has(neighbor)) {
        queue.push(neighbor);
      }
    }
  }

  return Array.from(visited);
}

export type SuggestedRole = 'parent' | 'child' | 'spouse' | 'sibling';

export interface SuggestedLink {
  /** The relative-name fact that gave the hint (on this factsheet, or on the other one). */
  factId: string;
  factType: string;
  factValue: string;
  suggestedFactsheetId: string;
  suggestedFactsheetTitle: string;
  /** For parent_child the parent is `from`: see `role` for which side the suggestion is. */
  relationshipType: RelationshipType;
  /** What the suggested factsheet would be to this one. */
  role: SuggestedRole;
  /** Whose fact gave the hint: this factsheet's, or the suggested one's. */
  factOn: 'this' | 'other';
  /** 0 to 1: how well the name agrees. A single word scores lower than a full name; a title-only match 0.5. */
  score: number;
  why: string;
}

const RELATIVE_ROLE: Record<string, { role: SuggestedRole; type: RelationshipType }> = {
  parent_name: { role: 'parent', type: 'parent_child' },
  child_name: { role: 'child', type: 'parent_child' },
  spouse_name: { role: 'spouse', type: 'spouse' },
  sibling_name: { role: 'sibling', type: 'sibling' },
};
/** What the fact's owner is to the person it names, seen from the named person. */
const INVERSE_ROLE: Record<SuggestedRole, SuggestedRole> = { parent: 'child', child: 'parent', spouse: 'spouse', sibling: 'sibling' };

/** Weight of a name hit of one word against a full name. */
const SINGLE_WORD_FACTOR = 0.6;
const FULL_NAME_FACTOR = 0.9;
const TITLE_ONLY_SCORE = 0.5;
const MAX_SUGGESTIONS = 20;

/**
 * Suggest factsheet links from relative-name facts (parent_name, child_name,
 * spouse_name, sibling_name). Only suggests; nothing is linked.
 *
 * Both directions are read: a relative-name fact on this factsheet against the
 * names of the others, and a relative-name fact on another factsheet against
 * this one's name. A name is read from name facts (given_name + surname, or
 * name, via resolveName); a factsheet without name facts is matched by its
 * title ("contains", as before) and scores 0.5. Rejected facts, dismissed
 * factsheets and factsheets already linked to this one are left out.
 */
export async function suggestFactsheetLinks(db: Database, factsheetId: string): Promise<SuggestedLink[]> {
  const rows = await db.all<{ id: string; factsheetId: string; factType: string; factValue: string; accepted: number | null; confidence: string }>(sql`
    SELECT f.id, f.factsheet_id AS factsheetId, f.fact_type AS factType, f.fact_value AS factValue, f.accepted, f.confidence
    FROM research_facts f
    JOIN factsheets s ON s.id = f.factsheet_id
    WHERE s.status != 'dismissed'
      AND (f.accepted IS NULL OR f.accepted = 1)
      AND f.fact_type IN ('name', 'given_name', 'surname', 'parent_name', 'child_name', 'spouse_name', 'sibling_name')
  `);
  const byFactsheet = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byFactsheet.get(r.factsheetId) ?? [];
    list.push(r);
    byFactsheet.set(r.factsheetId, list);
  }
  const mine = byFactsheet.get(factsheetId) ?? [];

  // A relationship proposal holds two people of the tree; it is nobody's relative.
  const sheets = await db.select().from(factsheets)
    .where(sql`${factsheets.id} != ${factsheetId} AND ${factsheets.status} != 'dismissed' AND ${factsheets.id} NOT IN (${PROPOSAL_FACTSHEET_IDS})`)
    .all();
  const linked = new Set((await getFactsheetLinks(db, factsheetId)).flatMap((l) => [l.fromFactsheetId, l.toFactsheetId]));
  const nameOf = (facts: typeof rows) => resolveName(facts);
  const fullName = (facts: typeof rows, title: string) => {
    const n = nameOf(facts);
    const text = n ? `${n.givenName} ${n.surname}`.trim() : '';
    return text ? { text, fromFacts: true } : { text: title, fromFacts: false };
  };
  const myName = fullName(mine, (await db.select({ title: factsheets.title }).from(factsheets).where(sql`${factsheets.id} = ${factsheetId}`).get())?.title ?? '');

  /** Score of a free-text name against a factsheet's name; 0 when it does not agree. */
  const score = (value: string, target: { text: string; fromFacts: boolean }) => {
    const v = value.trim();
    if (!v || !target.text) return 0;
    if (target.fromFacts) {
      const s = relativeNameScore(v, target.text);
      if (s < 0.8) return 0;
      return s * (nameWords(v).length >= 2 ? FULL_NAME_FACTOR : SINGLE_WORD_FACTOR);
    }
    const a = v.toLowerCase();
    const b = target.text.toLowerCase().trim();
    return b.includes(a) || a.includes(b) ? TITLE_ONLY_SCORE : 0;
  };

  const best = new Map<string, SuggestedLink>();
  const offer = (s: SuggestedLink) => {
    if (s.score <= 0) return;
    const key = `${s.suggestedFactsheetId}:${s.role}`;
    const known = best.get(key);
    if (!known || s.score > known.score) best.set(key, s);
  };

  for (const sheet of sheets) {
    if (linked.has(sheet.id)) continue;
    const theirs = byFactsheet.get(sheet.id) ?? [];
    const target = fullName(theirs, sheet.title);
    for (const f of mine) {
      const rel = RELATIVE_ROLE[f.factType];
      if (!rel) continue;
      offer({
        factId: f.id, factType: f.factType, factValue: f.factValue,
        suggestedFactsheetId: sheet.id, suggestedFactsheetTitle: sheet.title,
        relationshipType: rel.type, role: rel.role, factOn: 'this', score: score(f.factValue, target),
        why: `${f.factType} "${f.factValue}" on this factsheet agrees with the ${target.fromFacts ? 'name' : 'title'} "${target.text}".`,
      });
    }
    for (const f of theirs) {
      const rel = RELATIVE_ROLE[f.factType];
      if (!rel) continue;
      offer({
        factId: f.id, factType: f.factType, factValue: f.factValue,
        suggestedFactsheetId: sheet.id, suggestedFactsheetTitle: sheet.title,
        relationshipType: rel.type, role: INVERSE_ROLE[rel.role], factOn: 'other', score: score(f.factValue, myName),
        why: `${f.factType} "${f.factValue}" on "${sheet.title}" agrees with the ${myName.fromFacts ? 'name' : 'title'} of this factsheet.`,
      });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score || a.suggestedFactsheetId.localeCompare(b.suggestedFactsheetId)).slice(0, MAX_SUGGESTIONS);
}
