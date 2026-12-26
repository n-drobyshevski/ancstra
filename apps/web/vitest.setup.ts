import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, vi } from 'vitest';

// Next puts this on globalThis before anything else loads
// (next/dist/server/node-environment-baseline). Without it, a test that loads
// Next's server modules passes or fails by which files ran before it.
Object.assign(globalThis, { AsyncLocalStorage });

// Runs before every test file. With `isolate: false` workers and their module
// cache are shared between files, so a module evaluated under one file's
// vi.mock stubs would otherwise be reused by the next file.
vi.resetModules();

// Testing Library registers its auto-cleanup once, when the module is first
// evaluated. Register it per file so DOM never leaks across files.
afterEach(async () => {
  if (typeof document === 'undefined') return;
  const { cleanup } = await import('@testing-library/react');
  cleanup();
});
