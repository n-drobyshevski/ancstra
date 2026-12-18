import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const executeMultiple = vi.hoisted(() => vi.fn());
vi.mock('@libsql/client', () => ({ createClient: () => ({ executeMultiple }) }));

import { createTursoDatabase, runFamilySchemaDDL } from '../turso';

const notFound = () => new Error('SERVER_ERROR: Server returned HTTP status 404');

function apiAnswers(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
}

beforeEach(() => {
  vi.stubEnv('TURSO_ORG', 'acme');
  vi.stubEnv('TURSO_PLATFORM_TOKEN', 'test-token');
  executeMultiple.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('createTursoDatabase', () => {
  it('uses the address the API returns, region included', async () => {
    apiAnswers({ database: { Name: 'fam-1', Hostname: 'fam-1-acme.aws-eu-west-1.turso.io' } });
    await expect(createTursoDatabase('fam-1')).resolves.toEqual({
      url: 'libsql://fam-1-acme.aws-eu-west-1.turso.io',
    });
  });

  it('fails clearly when the API returns no address', async () => {
    apiAnswers({ database: { Name: 'fam-1' } });
    await expect(createTursoDatabase('fam-1')).rejects.toThrow(/no Hostname/);
  });
});

describe('runFamilySchemaDDL', () => {
  it('waits for a new database that still answers 404', async () => {
    executeMultiple.mockRejectedValueOnce(notFound()).mockResolvedValueOnce(undefined);
    const done = runFamilySchemaDDL('libsql://fam-1.turso.io');
    await vi.runAllTimersAsync();
    await done;
    expect(executeMultiple).toHaveBeenCalledTimes(2);
  });

  it('gives up when the 404 does not go away', async () => {
    executeMultiple.mockImplementation(async () => { throw notFound(); });
    const done = expect(runFamilySchemaDDL('libsql://fam-1.turso.io')).rejects.toThrow(/404/);
    await vi.runAllTimersAsync();
    await done;
    expect(executeMultiple).toHaveBeenCalledTimes(5);
  });

  it('does not retry other errors', async () => {
    executeMultiple.mockRejectedValueOnce(new Error('SERVER_ERROR: Server returned HTTP status 401'));
    await expect(runFamilySchemaDDL('libsql://fam-1.turso.io')).rejects.toThrow(/401/);
    expect(executeMultiple).toHaveBeenCalledTimes(1);
  });
});
