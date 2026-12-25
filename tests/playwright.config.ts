import path from 'node:path';
import { defineConfig } from '@playwright/test';

const PORT = 3001;
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || `http://localhost:${PORT}`;

/**
 * The dev server Playwright starts runs against a throwaway local data dir,
 * never the Turso databases in apps/web/.env.local: the specs sign up users
 * and create families. Next.js does not override a variable that is already
 * set (even to ''), so blanking these here wins over .env.local.
 * Set E2E_USE_ENV_DB=1 to opt out and use whatever .env.local points at.
 */
export const E2E_DATA_DIR = path.resolve(__dirname, '.e2e-data');
const isolatedDbEnv = process.env.E2E_USE_ENV_DB
  ? {}
  : {
      CENTRAL_DATABASE_URL: '',
      DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      TURSO_ORG: '',
      TURSO_PLATFORM_TOKEN: '',
      ANCSTRA_DATA_DIR: E2E_DATA_DIR,
    };

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  // Specs share one dev server and one database; keep them sequential.
  workers: 1,
  use: {
    baseURL: BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    command: `pnpm --filter web exec next dev --port ${PORT}`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      ...process.env,
      ...isolatedDbEnv,
      NEXTAUTH_URL: BASE_URL,
      AUTH_URL: BASE_URL,
      NEXT_PUBLIC_APP_URL: BASE_URL,
      AUTH_TRUST_HOST: 'true',
    } as Record<string, string>,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
});
