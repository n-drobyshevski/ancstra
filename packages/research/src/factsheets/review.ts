import { and, eq, inArray } from 'drizzle-orm';
import { factsheets, persons, researchFacts, researchItems } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { jaroWinkler } from '@ancstra/matching';
import { resolveName, type ResolvedName } from '../facts/name-from-facts';
import { analyzeSupport, confidenceWarning, loadEvidenceItems, quoteOccursIn } from '../evidence';
import { checkLifespan, checkParentChild, checkSpouses, type DateCheck } from '../threads/candidate-checks';
import { datesFromFacts } from '../threads/candidates';
import { loadFactsheetFacts, unresolvedConflictsOf } from './validation';
import { getFactsheetLinks } from './links';
import { LIKELY_DUPLICATE_SCORE, checkDuplicates, nameWords, patronymicsOf, relativeNameScore } from './duplicate-check';

/**
 * One review of a factsheet, shared by the connector's review_factsheet,
 * the ready gate of build_factsheet, get_family_group and export_report.
 * Read-only: it never changes a fact, a link or a status.
 *
 * Blocking issues keep a factsheet from being marked ready; warnings are for
 * the reviewer. The checks, and what each means:
 *
 *  blocking
 *   - fact_without_source    a (non-rejected) fact cites no saved source.
 *   - quote_not_in_source    the fact's quote is not in its source's excerpt
 *                            (whitespace is ignored, nothing else).
 *   - unresolved_conflict    values that really disagree and nobody decided
 *                            (the shared conflict rules).
 *   - date_*                 impossible dates within the factsheet: died
 *                            before being born, older than 110, married before 12.
 *   - link_*                 impossible dates across a parent_child, spouse or
 *                            partner link (parent younger than 12, born after the
 *                            child, …): the shared candidate date checks.
 *   - patronymic_only_parent a parent_name fact rated above low whose value is
 *                            only the person's own patronymic (see below).
 *   - patronymic_only_link   a parent_child link rated above low that rests on
 *                            such facts alone.
 *   - linked_to_living_person  a fact or the factsheet's promoted person may be
 *                            living. Nothing else is reported then.
 *  warning
 *   - date_* / link_*        unlikely (not impossible) dates.
 *   - link_unsupported       no fact supports a link (see below).
 *   - patronymic_maybe_parent  as patronymic_only_parent, but the fact has no
 *                            quote so it cannot be told.
 *   - likely_duplicate       a person in the tree scores >= LIKELY_DUPLICATE_SCORE.
 *   - confidence_above_sources  confidence higher than the evidence rule allows.
 *   - fact_no_quote          a fact with a source but no quote.
 *
 * "Supports a link": a link is supported when it names an evidence fact
 * (source_fact_id), or when a relative-name fact on either factsheet names the
 * other factsheet's person: for parent_child a parent_name on the child, or a
 * child_name on the parent; for spouse/partner a spouse_name on either side; for
 * sibling a sibling_name on either side. "Names" means the fact's value agrees
 * (word by word, any order, spelling variants allowed, extra words ignored)
 * with the other factsheet's name facts, or its title when it has no name facts.
 *
 * "Only from a patronymic": the person's own name carries a patronymic
 * ("Pyotr Sergeevich"), the parent_name value is a single word that is that
 * patronymic's stem ("Sergei"), and the fact's quote contains no word that
 * says "parent" (father, mother, son of, сын, …). The quote must exist: with no
 * quote this cannot be seen reliably, so it is a warning, not a block.
 */

export type IssueSeverity = 'blocking' | 'warning';

export interface Issue {
  code: string;
  severity: IssueSeverity;
  message: string;
  factId?: string;
  linkId?: string;
  /** The factsheet that was reviewed. */
  factsheetId?: string;
  personId?: string;
}

export interface FactsheetReview {
  blocking: Issue[];
  warnings: Issue[];
}

type FactRow = typeof researchFacts.$inferSelect;

const isLive = (f: { accepted: boolean | null }) => f.accepted !== false;

/** Words that say a quote is about a parent. Lower case; matched as substrings of the lower-cased quote. */
const PARENT_WORDS = [
  'father', 'mother', 'parent', 'son of', 'daughter of', 'child of', 'born to', 'his dad', 'her dad',
  'отец', 'отца', 'мать', 'матери', 'родител', 'сын', 'дочь', 'дочер', 'бать', 'маць', 'мац',
  'ojciec', 'ojca', 'matka', 'matki', 'rodzic', 'syn ', 'córka', 'corka', 'córki',
  'батько', 'батька', 'син ', 'донька',
];

const PATRONYMIC_SUFFIX = /(?:инична|ович|евич|ьич|ич|овна|евна|ична|ыч|овіч|евіч|авіч|яўна|ovich|evich|ovych|evych|ovna|evna|ivna|ich|ych)$/;

type PatronymicVerdict = 'only' | 'maybe' | 'no';

/** Is this parent_name fact only the person's patronymic written out? See the module note. */
function patronymicVerdict(fact: Pick<FactRow, 'factValue' | 'quote'>, patronymics: string[]): PatronymicVerdict {
  if (patronymics.length === 0) return 'no';
  const value = nameWords(fact.factValue);
  if (value.length !== 1) return 'no';
  const matches = patronymics.some((p) => jaroWinkler(p.replace(PATRONYMIC_SUFFIX, ''), value[0]) >= 0.85);
  if (!matches) return 'no';
  const quote = fact.quote?.trim();
  if (!quote) return 'maybe';
  const lower = quote.toLowerCase();
  return PARENT_WORDS.some((w) => lower.includes(w)) ? 'no' : 'only';
}

interface SheetData {
  id: string;
  title: string;
  status: string;
  promotedPersonId: string | null;
  facts: FactRow[];
  name: ResolvedName | null;
}

async function loadSheet(db: Database, id: string): Promise<SheetData | null> {
  const sheet = await db.select().from(factsheets).where(eq(factsheets.id, id)).get();
  if (!sheet) return null;
  const facts = await db.select().from(researchFacts).where(eq(researchFacts.factsheetId, id)).orderBy(researchFacts.factType, researchFacts.id).all();
  return { id, title: sheet.title, status: sheet.status, promotedPersonId: sheet.promotedPersonId, facts, name: resolveName(facts.filter(isLive)) };
}

/** Living people each factsheet is tied to (through its facts or its promoted person). */
export async function livingPersonsOfFactsheets(db: Database, factsheetIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const ids = [...new Set(factsheetIds)];
  if (ids.length === 0) return out;
  const sheets = await db.select({ id: factsheets.id, promotedPersonId: factsheets.promotedPersonId }).from(factsheets).where(inArray(factsheets.id, ids)).all();
  const facts = await db
    .select({ factsheetId: researchFacts.factsheetId, personId: researchFacts.personId, accepted: researchFacts.accepted })
    .from(researchFacts)
    .where(inArray(researchFacts.factsheetId, ids))
    .all();
  const personsOf = new Map<string, Set<string>>();
  const add = (sheetId: string | null, personId: string | null) => {
    if (!sheetId || !personId) return;
    const set = personsOf.get(sheetId) ?? new Set<string>();
    set.add(personId);
    personsOf.set(sheetId, set);
  };
  for (const s of sheets) add(s.id, s.promotedPersonId);
  for (const f of facts) if (f.accepted !== false) add(f.factsheetId, f.personId);
  const all = [...new Set([...personsOf.values()].flatMap((s) => [...s]))];
  if (all.length === 0) return out;
  const living = new Set(
    (await db.select({ id: persons.id }).from(persons).where(and(inArray(persons.id, all), eq(persons.isLiving, true))).all()).map((r) => r.id),
  );
  for (const [sheetId, set] of personsOf) {
    const hit = [...set].filter((p) => living.has(p));
    if (hit.length > 0) out.set(sheetId, hit);
  }
  return out;
}

function agreesWith(value: string, other: SheetData): boolean {
  const name = other.name ? `${other.name.givenName} ${other.name.surname}`.trim() : other.title;
  return name !== '' && relativeNameScore(value, name) >= 0.8;
}

const severityOf = (v: DateCheck['verdict']) => (v === 'impossible' ? 'blocking' : v === 'unlikely' ? 'warning' : null);

export async function reviewFactsheet(db: Database, factsheetId: string): Promise<FactsheetReview> {
  const blocking: Issue[] = [];
  const warnings: Issue[] = [];
  const add = (issue: Omit<Issue, 'factsheetId'>) => {
    (issue.severity === 'blocking' ? blocking : warnings).push({ ...issue, factsheetId });
  };

  const sheet = await loadSheet(db, factsheetId);
  if (!sheet) {
    add({ code: 'factsheet_not_found', severity: 'blocking', message: `No factsheet ${factsheetId}.` });
    return { blocking, warnings };
  }

  // A living person ends the review: nothing about them is looked at or reported.
  const living = (await livingPersonsOfFactsheets(db, [factsheetId])).get(factsheetId);
  if (living) {
    for (const personId of living) {
      add({ code: 'linked_to_living_person', severity: 'blocking', personId, message: `This factsheet is tied to a person who may be living (${personId}). Ancstra does not research living people through the connector.` });
    }
    return { blocking, warnings };
  }

  const facts = sheet.facts.filter(isLive);
  const itemIds = [...new Set(facts.flatMap((f) => (f.researchItemId ? [f.researchItemId] : [])))];
  const itemRows = itemIds.length
    ? await db.select({ id: researchItems.id, fullText: researchItems.fullText }).from(researchItems).where(inArray(researchItems.id, itemIds)).all()
    : [];
  const itemText = new Map(itemRows.map((i) => [i.id, i.fullText]));
  const label = (f: FactRow) => `${f.factType} "${f.factValue}"`;

  // Sources and quotes.
  for (const f of facts) {
    if (!f.researchItemId || !itemText.has(f.researchItemId)) {
      add({ code: 'fact_without_source', severity: 'blocking', factId: f.id, message: `Fact ${label(f)} cites no saved source.` });
    } else if (f.quote?.trim()) {
      if (!quoteOccursIn(f.quote, itemText.get(f.researchItemId))) {
        add({ code: 'quote_not_in_source', severity: 'blocking', factId: f.id, message: `The quote of fact ${label(f)} is not in the excerpt of source ${f.researchItemId}.` });
      }
    } else {
      add({ code: 'fact_no_quote', severity: 'warning', factId: f.id, message: `Fact ${label(f)} has no quote from its source.` });
    }
  }

  // Conflicts nobody decided.
  const ruleFacts = (await loadFactsheetFacts(db, [factsheetId])).get(factsheetId) ?? [];
  for (const c of unresolvedConflictsOf(ruleFacts)) {
    add({
      code: 'unresolved_conflict', severity: 'blocking', factId: c.facts[0]?.id,
      message: `Unresolved conflict in ${c.factType}: ${[...new Set(c.facts.map((f) => f.factValue))].join(' vs ')}. Decide with resolve_conflict.`,
    });
  }

  // Dates within the factsheet.
  const dates = datesFromFacts(facts);
  for (const check of checkLifespan(dates)) {
    const severity = severityOf(check.verdict);
    if (severity) add({ code: `date_${check.check}`, severity, message: `${check.check.replace(/_/g, ' ')}: ${check.verdict}. ${check.detail}` });
  }

  // Links: dates across them, support, patronymic-only kinship.
  const links = await getFactsheetLinks(db, factsheetId);
  const otherIds = [...new Set(links.map((l) => (l.fromFactsheetId === factsheetId ? l.toFactsheetId : l.fromFactsheetId)))];
  const otherLiving = await livingPersonsOfFactsheets(db, otherIds);
  const others = new Map<string, SheetData>();
  for (const id of otherIds) {
    const o = await loadSheet(db, id);
    if (o && o.status !== 'dismissed') others.set(id, o);
  }
  const patronymics = sheet.name ? patronymicsOf(sheet.name) : [];

  for (const l of links) {
    const otherId = l.fromFactsheetId === factsheetId ? l.toFactsheetId : l.fromFactsheetId;
    const other = others.get(otherId);
    if (!other) continue;
    if (otherLiving.has(otherId)) {
      add({ code: 'linked_to_living_person', severity: 'blocking', linkId: l.id, personId: otherLiving.get(otherId)![0], message: `Link ${l.id} leads to a factsheet tied to a person who may be living (${otherLiving.get(otherId)![0]}).` });
      continue;
    }
    const otherFacts = other.facts.filter(isLive);
    const theirDates = datesFromFacts(otherFacts);
    const iAmParent = l.fromFactsheetId === factsheetId;
    let checks: DateCheck[] = [];
    if (l.relationshipType === 'parent_child') checks = iAmParent ? checkParentChild(dates, theirDates) : checkParentChild(theirDates, dates);
    else if (l.relationshipType === 'spouse' || l.relationshipType === 'partner') checks = checkSpouses(dates, theirDates);
    for (const check of checks) {
      const severity = severityOf(check.verdict);
      if (severity) add({ code: `link_${check.check}`, severity, linkId: l.id, message: `${l.relationshipType} link to "${other.title}": ${check.check.replace(/_/g, ' ')} is ${check.verdict}. ${check.detail}` });
    }

    // Support: an evidence fact, or a relative-name fact naming the other side.
    const parent = l.relationshipType === 'parent_child' ? (iAmParent ? sheet : other) : null;
    const child = l.relationshipType === 'parent_child' ? (iAmParent ? other : sheet) : null;
    const named = (from: SheetData, types: string[], target: SheetData) =>
      from.facts.filter((f) => isLive(f) && types.includes(f.factType) && agreesWith(f.factValue, target));
    let supporting: FactRow[] = [];
    if (parent && child) supporting = [...named(child, ['parent_name'], parent), ...named(parent, ['child_name'], child)];
    else if (l.relationshipType === 'sibling') supporting = [...named(sheet, ['sibling_name'], other), ...named(other, ['sibling_name'], sheet)];
    else supporting = [...named(sheet, ['spouse_name'], other), ...named(other, ['spouse_name'], sheet)];
    if (!l.sourceFactId && supporting.length === 0) {
      add({ code: 'link_unsupported', severity: 'warning', linkId: l.id, message: `No fact supports the ${l.relationshipType} link to "${other.title}": no evidence fact is named on the link, and no ${l.relationshipType === 'parent_child' ? 'parent_name or child_name' : l.relationshipType === 'sibling' ? 'sibling_name' : 'spouse_name'} fact names the other person.` });
    }

    // A parent_child link resting only on the child's patronymic.
    if (parent && child && l.confidence !== 'low' && l.confidence !== 'unknown') {
      const childPatronymics = child.name ? patronymicsOf(child.name) : [];
      const verdicts = supporting.map((f) => (f.factType === 'parent_name' ? patronymicVerdict(f, childPatronymics) : 'no'));
      const onlyPatronymic = supporting.length > 0 && verdicts.every((v) => v !== 'no') && (!l.sourceFactId || supporting.some((f) => f.id === l.sourceFactId));
      if (onlyPatronymic) {
        const sure = verdicts.every((v) => v === 'only');
        add({
          code: sure ? 'patronymic_only_link' : 'patronymic_maybe_link', severity: sure ? 'blocking' : 'warning', linkId: l.id,
          message: `The parent_child link between "${parent.title}" and "${child.title}" is rated ${l.confidence} but rests only on the child's patronymic${sure ? '' : ' (the facts have no quote, so this cannot be confirmed)'}; a patronymic alone does not show who the parent is. Rate the link low, or find a record that names the parent.`,
        });
      }
    }
  }

  // Parent facts that are only the person's own patronymic.
  for (const f of facts) {
    if (f.factType !== 'parent_name' || f.confidence === 'low' || f.confidence === 'unknown') continue;
    const verdict = patronymicVerdict(f, patronymics);
    if (verdict === 'only') {
      add({ code: 'patronymic_only_parent', severity: 'blocking', factId: f.id, message: `parent_name "${f.factValue}" is rated ${f.confidence} but is only the person's patronymic: the quote does not say it is a parent. Rate it low, or quote a record that names the parent.` });
    } else if (verdict === 'maybe') {
      add({ code: 'patronymic_maybe_parent', severity: 'warning', factId: f.id, message: `parent_name "${f.factValue}" looks like the person's patronymic and has no quote; if it is only inferred from the patronymic, rate it low.` });
    }
  }

  // Look-alikes in the tree (names stay out: the id is enough to look them up).
  for (const d of (await checkDuplicates(db, factsheetId)).filter((m) => m.score >= LIKELY_DUPLICATE_SCORE).slice(0, 3)) {
    add({ code: 'likely_duplicate', severity: 'warning', personId: d.personId, message: `Looks like person ${d.personId} ${d.notOurs ? 'whom the user marked as not ours' : 'already in the tree'} (score ${d.score.toFixed(2)}; agrees on ${d.matched.join(', ') || 'little'}${d.contradicts.length ? `; differs on ${d.contradicts.join(', ')}` : ''}).` });
  }

  // Confidence above what the sources allow.
  const items = await loadEvidenceItems(db, itemIds);
  for (const f of facts) {
    const message = confidenceWarning(f.confidence, analyzeSupport(f, facts, items));
    if (message) add({ code: 'confidence_above_sources', severity: 'warning', factId: f.id, message: `${label(f)}: ${message}` });
  }

  return { blocking, warnings };
}

/** The blocking issues as one line each, for an error message. */
export function describeBlocking(issues: Issue[]): string {
  return issues.map((i) => `- [${i.code}] ${i.message}`).join('\n');
}
