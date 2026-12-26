// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GET } from '@/app/api/health/route';

describe('GET /api/health', () => {
  // Anyone can read this, so a new field needs a decision, not an accident.
  it('says it is up and gives away nothing but the version details', async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(Object.keys(body).sort()).toEqual(['builtAt', 'commit', 'env', 'status', 'version']);
  });
});
