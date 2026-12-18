import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import { getFamiliesDir } from '@ancstra/db';

const { createTursoDatabase, runFamilySchemaDDL } = vi.hoisted(() => ({
  createTursoDatabase: vi.fn(async (_name: string) => ({ url: 'libsql://ancstra-fam-test-org.turso.io' })),
  runFamilySchemaDDL: vi.fn(async (_url: string): Promise<void> => undefined),
}));
vi.mock('@ancstra/db/turso', () => ({ createTursoDatabase, runFamilySchemaDDL }));

import { createFamily } from '../src/families';

/** A central database whose first write fails, as if the registry were down. */
const brokenCentral = () =>
  ({ insert: () => ({ values: () => ({ run: async () => { throw new Error('central down'); } }) }) }) as never;

describe('createFamily when a later step fails', () => {
  beforeEach(() => {
    createTursoDatabase.mockClear();
    runFamilySchemaDDL.mockClear();
  });
  afterEach(() => {
    delete process.env.CENTRAL_DATABASE_URL;
    vi.restoreAllMocks();
  });

  it('web mode: logs the provisioned database for manual cleanup and rethrows', async () => {
    process.env.CENTRAL_DATABASE_URL = 'libsql://central.example.test';
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(createFamily(brokenCentral(), { name: 'Orphans', ownerId: 'u1' })).rejects.toThrow('central down');
    expect(createTursoDatabase).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('[create_family] orphaned database', 'Orphans', 'libsql://ancstra-fam-test-org.turso.io');
  });

  it('web mode: a failure before the database exists logs nothing', async () => {
    process.env.CENTRAL_DATABASE_URL = 'libsql://central.example.test';
    createTursoDatabase.mockRejectedValueOnce(new Error('Turso API error: 500'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(createFamily(brokenCentral(), { name: 'Nothing', ownerId: 'u1' })).rejects.toThrow('Turso API error');
    expect(error).not.toHaveBeenCalled();
  });

  it('local mode: removes the database file it just created', async () => {
    delete process.env.CENTRAL_DATABASE_URL;
    // The mocked DDL stands in for the real one by creating the file.
    runFamilySchemaDDL.mockImplementationOnce(async (url: string) => { fs.writeFileSync(url.replace(/^file:/, ''), ''); });
    const before = fs.existsSync(getFamiliesDir()) ? fs.readdirSync(getFamiliesDir()) : [];
    await expect(createFamily(brokenCentral(), { name: 'Local', ownerId: 'u1' })).rejects.toThrow('central down');
    const after = fs.existsSync(getFamiliesDir()) ? fs.readdirSync(getFamiliesDir()) : [];
    expect(after).toEqual(before);
  });
});
