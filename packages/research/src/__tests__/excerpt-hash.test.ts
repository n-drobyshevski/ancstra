import { describe, it, expect } from 'vitest';
import { excerptHash } from '../items/excerpt-hash';

describe('excerptHash', () => {
  it('ignores whitespace layout and case', () => {
    expect(excerptHash('Karl  Exampleson,\n baptised 1850 ')).toBe(excerptHash('karl exampleson, baptised 1850'));
  });
  it('tells different passages apart', () => {
    expect(excerptHash('Karl Exampleson, baptised 1850')).not.toBe(excerptHash('Karl Exampleson, baptised 1851'));
  });
  it('is a sha256 hex digest', () => {
    expect(excerptHash('x')).toMatch(/^[0-9a-f]{64}$/);
  });
});
