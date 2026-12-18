import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { E2E_DATA_DIR } from '../playwright.config';

/**
 * Start every run from an empty local database: wipe the throwaway data dir
 * and create the central schema with the repo's own db:init:local script.
 */
export default function globalSetup() {
  if (process.env.E2E_USE_ENV_DB || process.env.PLAYWRIGHT_BASE_URL) return;

  try {
    fs.rmSync(E2E_DATA_DIR, { recursive: true, force: true });
  } catch {
    // A reused dev server can still hold the file open (EBUSY on Windows).
    // init is idempotent and specs use unique emails, so carry on.
  }

  execSync('pnpm --filter @ancstra/db db:init:local', {
    cwd: path.resolve(__dirname, '..', '..'),
    stdio: 'inherit',
    env: {
      ...process.env,
      CENTRAL_DATABASE_URL: '',
      ANCSTRA_DATA_DIR: E2E_DATA_DIR,
    },
  });
}
