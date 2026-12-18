/**
 * Pure helper (no node imports — safe for client bundles).
 * Build a genealogy-focused search query string.
 */
export interface GenealogyQueryInput {
  givenName?: string;
  surname?: string;
  birthYear?: number | string;
  deathYear?: number | string;
  location?: string;
  birthPlace?: string;
  freeText?: string;
}

export function buildGenealogyQuery(query: GenealogyQueryInput): string {
  const parts: string[] = [];

  // Build the name portion in quotes for exact matching
  const nameParts = [query.givenName, query.surname].filter(Boolean);
  if (nameParts.length > 0) {
    parts.push(`"${nameParts.join(' ')}"`);
  }

  parts.push('genealogy');

  if (query.birthYear) parts.push(String(query.birthYear));
  if (query.deathYear) parts.push(String(query.deathYear));
  if (query.location) parts.push(query.location);
  if (query.birthPlace) parts.push(query.birthPlace);
  if (query.freeText) parts.push(query.freeText);

  return parts.join(' ').trim();
}
