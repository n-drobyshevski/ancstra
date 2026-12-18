import { sql, type SQL } from 'drizzle-orm';
import type { TreeTableFilters } from '../tree/search-params';
import { RELATIVE_FACT_TYPES_SQL } from '../research/relative-fact-types-sql';

// WHERE predicates for the tree-table query — mirrors buildPersonsWhere with
// the small differences in URL surface (living: 'living'|'deceased' vs the
// /persons 'alive'|'deceased'; same column names because both read from the
// denormalized `person_summary ps` table).
export function buildTreeTableWhere(
  filters: TreeTableFilters,
  restrictedIds?: readonly string[],
): SQL[] {
  const conditions: SQL[] = [];

  if (restrictedIds !== undefined) {
    if (restrictedIds.length === 0) {
      conditions.push(sql`1 = 0`);
      return conditions;
    }
    const idList = sql.join(restrictedIds.map((id) => sql`${id}`), sql`, `);
    conditions.push(sql`ps.person_id IN (${idList})`);
  }

  if (filters.sex.length > 0 && filters.sex.length < 3) {
    const list = sql.join(filters.sex.map((s) => sql`${s}`), sql`, `);
    conditions.push(sql`ps.sex IN (${list})`);
  }

  if (filters.living.length === 1) {
    if (filters.living[0] === 'living') {
      conditions.push(sql`ps.is_living = 1`);
    } else {
      conditions.push(sql`ps.is_living = 0`);
    }
  }

  if (filters.validation.length === 1) {
    conditions.push(sql`ps.validation = ${filters.validation[0]}`);
  }

  if (filters.bornFrom !== null) {
    conditions.push(sql`ps.birth_date_sort >= ${filters.bornFrom * 10000}`);
  }
  if (filters.bornTo !== null) {
    conditions.push(sql`ps.birth_date_sort <= ${filters.bornTo * 10000 + 9999}`);
  }
  if (filters.diedFrom !== null) {
    conditions.push(sql`ps.death_date_sort >= ${filters.diedFrom * 10000}`);
  }
  if (filters.diedTo !== null) {
    conditions.push(sql`ps.death_date_sort <= ${filters.diedTo * 10000 + 9999}`);
  }

  if (filters.place.trim() !== '') {
    const pattern = `%${filters.place.trim()}%`;
    if (filters.placeScope === 'birth') {
      conditions.push(sql`EXISTS (SELECT 1 FROM events e WHERE e.person_id = ps.person_id AND e.event_type = 'birth' AND e.place_text LIKE ${pattern} COLLATE NOCASE)`);
    } else {
      conditions.push(sql`EXISTS (SELECT 1 FROM events e WHERE e.person_id = ps.person_id AND e.place_text LIKE ${pattern} COLLATE NOCASE)`);
    }
  }

  switch (filters.citations) {
    case 'none':
      conditions.push(sql`ps.sources_count = 0`);
      break;
    case 'gte1':
      conditions.push(sql`ps.sources_count >= 1`);
      break;
    case 'gte3':
      conditions.push(sql`ps.sources_count >= 3`);
      break;
    case 'any':
    default:
      break;
  }

  if (filters.complGte !== null) {
    conditions.push(sql`ps.completeness >= ${filters.complGte}`);
  }

  if (filters.hasProposals) {
    // Bundle A 2026-05-23: reads from draft factsheets + research_facts.
    // Matches both the asserting subject (rf.person_id) and the asserted
    // target (rf.fact_value, which is person2Id post-T8 fix).
    conditions.push(sql`EXISTS (
      SELECT 1 FROM research_facts rf
      JOIN factsheets fs ON fs.id = rf.factsheet_id
      WHERE fs.status = 'draft'
        AND fs.entity_type = 'family_unit'
        AND rf.extraction_method = 'ai_extracted'
        AND rf.fact_type IN (${RELATIVE_FACT_TYPES_SQL})
        AND (rf.person_id = ps.person_id OR rf.fact_value = ps.person_id)
    )`);
  }

  return conditions;
}
