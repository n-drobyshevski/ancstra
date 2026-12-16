import os from 'os';
import path from 'path';

/**
 * Single source of truth for local-mode data paths.
 *
 * Layout (default root is ~/.ancstra):
 *   <root>/ancstra.sqlite          central database
 *   <root>/families/<file>.sqlite  one database per family
 *   <root>/backups/                backup output
 *
 * Set ANCSTRA_DATA_DIR to use another root (tests, a second profile, a
 * portable install). Every function reads the environment at call time.
 */

/** Root directory for local data. ANCSTRA_DATA_DIR wins, else ~/.ancstra. */
export function getLocalDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.ANCSTRA_DATA_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.ancstra');
}

/** Path of the central SQLite database in local mode. */
export function getCentralDbPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getLocalDataDir(env), 'ancstra.sqlite');
}

/** Directory holding one SQLite file per family in local mode. */
export function getFamiliesDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getLocalDataDir(env), 'families');
}

/** Directory used for database backups in local mode. */
export function getBackupsDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getLocalDataDir(env), 'backups');
}

/**
 * Build the `file:` URL string that @libsql/client accepts for an absolute
 * filesystem path, on both POSIX and Windows.
 *
 * @libsql/client does not convert the URL back with fileURLToPath. Its parser
 * (@libsql/core uri.ts) takes everything after `file:` as the path, percent
 * decodes it and hands it to the native driver. So the path has to go in
 * unchanged, with backslashes and drive letter intact:
 *   /home/me/.ancstra/f.sqlite          -> file:/home/me/.ancstra/f.sqlite
 *   C:\Users\me\.ancstra\f.sqlite       -> file:C:\Users\me\.ancstra\f.sqlite
 * A WHATWG URL (pathToFileURL) would give file:///C:/Users/..., which the
 * client decodes to the path "/C:/Users/..." with a leading slash. Only `%`,
 * `?` and `#` are escaped, because the parser would otherwise read them as
 * percent escapes, query or fragment.
 */
export function toLibsqlFileUrl(absPath: string): string {
  const escaped = absPath
    .replace(/%/g, '%25')
    .replace(/\?/g, '%3F')
    .replace(/#/g, '%23');
  return `file:${escaped}`;
}
