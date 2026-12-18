import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, vi } from 'vitest';

// Runs before every test file. With `isolate: false` the worker's module
// cache is shared between files, so clear it to keep each file's vi.mock
// stubs from leaking into the next file.
vi.resetModules();

// Keep local-mode file creation (createFamily) out of the real ~/.ancstra.
// Each test file gets its own temporary data directory, removed afterwards.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-auth-test-'));
process.env.ANCSTRA_DATA_DIR = dataDir;

afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});
