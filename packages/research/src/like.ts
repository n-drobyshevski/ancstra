import { sql, type SQL } from 'drizzle-orm';

/**
 * Pattern for a parameterised `col LIKE ? ESCAPE '\'` that matches `text`
 * anywhere. `%`, `_` and the escape character in the input are literals.
 * (SQLite's LIKE ignores case for ASCII only.)
 */
export function likeContains(text: string): string {
  return `%${text.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * `column` contains `text`, whatever its case. SQLite folds ASCII only, so for
 * other scripts the usual spellings are tried: as typed, lower case, with a
 * capital, and all capitals.
 */
export function likeAnyCase(column: SQL, text: string): SQL {
  const t = text.trim();
  const lower = t.toLowerCase();
  const forms = new Set([t, lower, lower.slice(0, 1).toUpperCase() + lower.slice(1), t.toUpperCase()]);
  // eslint-disable-next-line no-control-regex
  const patterns = [...(/^[\x00-\x7f]*$/.test(t) ? [t] : forms)].map(likeContains);
  return sql`(${sql.join(patterns.map((p) => sql`${column} LIKE ${p} ESCAPE '\\'`), sql` OR `)})`;
}
