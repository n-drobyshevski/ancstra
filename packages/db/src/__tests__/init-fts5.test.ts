import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { initFts5 } from '../index';
import { PERSONS_FTS_VERSION, PERSONS_FTS_META_KEY } from '../persons-fts';

// initFts5 (legacy CLI path) must build the same index as ensureFamilySchema,
// otherwise it would reinstall raw-text triggers on an upgraded DB.
describe('initFts5', () => {
  it('builds the folded index and writes the version marker on a local file DB', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-fts-'));
    const file = path.join(dir, 'family.db');
    try {
      const seed = new Database(file);
      seed.exec(`CREATE TABLE person_names (id TEXT PRIMARY KEY, given_name TEXT NOT NULL, surname TEXT NOT NULL)`);
      seed.prepare(`INSERT INTO person_names VALUES (?, ?, ?)`).run('a', 'Пётр', 'Дробышевский');
      seed.close();

      initFts5(file);
      initFts5(file); // idempotent

      const db = new Database(file);
      expect(db.prepare(`SELECT rowid FROM persons_fts WHERE persons_fts MATCH '"петр"*'`).all()).toHaveLength(1);
      expect(
        db.prepare(`SELECT value FROM _ancstra_meta WHERE key = ?`).get(PERSONS_FTS_META_KEY),
      ).toEqual({ value: PERSONS_FTS_VERSION });
      db.prepare(`INSERT INTO person_names VALUES (?, ?, ?)`).run('b', 'Алёна', 'Муха');
      expect(db.prepare(`SELECT rowid FROM persons_fts WHERE persons_fts MATCH '"алена"*'`).all()).toHaveLength(1);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
