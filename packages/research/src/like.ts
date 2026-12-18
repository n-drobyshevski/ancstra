/**
 * Pattern for a parameterised `col LIKE ? ESCAPE '\'` that matches `text`
 * anywhere. `%`, `_` and the escape character in the input are literals.
 * (SQLite's LIKE ignores case for ASCII only.)
 */
export function likeContains(text: string): string {
  return `%${text.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
