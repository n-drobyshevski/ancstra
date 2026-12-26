/** Address of the search page for a query, a person and the sources to ask. */
export function searchUrl({ query, person, sources }: { query?: string; person?: string | null; sources?: string }): string {
  const params = new URLSearchParams();
  if (person) params.set('person', person);
  if (query?.trim()) params.set('q', query.trim());
  if (sources) params.set('in', sources);
  return params.size > 0 ? `/research?${params}` : '/research';
}
