import { vi } from 'vitest';

// Runs before every test file. With `isolate: false` the worker's module
// cache is shared between files, so clear it to keep each file's vi.mock
// stubs from leaking into the next file.
vi.resetModules();
