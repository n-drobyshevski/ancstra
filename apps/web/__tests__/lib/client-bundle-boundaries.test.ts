import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Client components import these modules. Each one must stay free of
 * server-only dependencies, or the bundler ships them to every page:
 * `@ancstra/auth/experimental` pulled drizzle-orm and the central schema
 * into the browser, and the `@ancstra/shared` barrel pulled in pino.
 */
const root = path.resolve(__dirname, '../../../..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
const importsOf = (src: string) =>
  [...src.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)]
    .filter((m) => !/^\s*import\s+type\s/.test(m[0]))
    .map((m) => m[1]);

describe('modules shared with the browser', () => {
  it('auth experimental keys import nothing', () => {
    expect(importsOf(read('packages/auth/src/experimental-keys.ts'))).toEqual([]);
  });

  it('shared completeness imports nothing', () => {
    expect(importsOf(read('packages/shared/src/completeness.ts'))).toEqual([]);
  });

  it.each([
    'apps/web/hooks/use-experimental-features.ts',
    'apps/web/components/research/workspace/workspace-tabs.tsx',
    'apps/web/components/settings/experimental-features-form.tsx',
    'apps/web/lib/persons/completeness.ts',
  ])('%s avoids the server-side entry points', (file) => {
    const imports = importsOf(read(file));
    expect(imports).not.toContain('@ancstra/auth/experimental');
    expect(imports).not.toContain('@ancstra/shared');
  });
});
