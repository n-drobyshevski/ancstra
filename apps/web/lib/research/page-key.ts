/** The same page under http/https, with or without www, a trailing slash or a #fragment. */
export function pageKey(url: string): string {
  return url.trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/#.*$/, '').replace(/\/$/, '');
}

/** A query for comparing with the log, whatever the case, quotes and spacing: people log loosely. */
export function queryKey(query: string): string {
  return query.toLowerCase().replace(/["'«»“”„]/g, '').replace(/\s+/g, ' ').trim();
}
