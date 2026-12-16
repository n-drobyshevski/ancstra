import { describe, it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import {
  getLocalDataDir,
  getCentralDbPath,
  getFamiliesDir,
  getBackupsDir,
  toLibsqlFileUrl,
} from '../local-paths';

describe('local data paths', () => {
  it('defaults to ~/.ancstra', () => {
    const root = path.join(os.homedir(), '.ancstra');
    expect(getLocalDataDir({})).toBe(root);
    expect(getCentralDbPath({})).toBe(path.join(root, 'ancstra.sqlite'));
    expect(getFamiliesDir({})).toBe(path.join(root, 'families'));
    expect(getBackupsDir({})).toBe(path.join(root, 'backups'));
  });

  it('honours ANCSTRA_DATA_DIR', () => {
    const root = path.resolve('/tmp/ancstra-x');
    const env = { ANCSTRA_DATA_DIR: root };
    expect(getLocalDataDir(env)).toBe(root);
    expect(getCentralDbPath(env)).toBe(path.join(root, 'ancstra.sqlite'));
    expect(getFamiliesDir(env)).toBe(path.join(root, 'families'));
  });

  it('treats an empty ANCSTRA_DATA_DIR as unset', () => {
    expect(getLocalDataDir({ ANCSTRA_DATA_DIR: '  ' })).toBe(path.join(os.homedir(), '.ancstra'));
  });
});

describe('toLibsqlFileUrl', () => {
  it('keeps a POSIX path as is after file:', () => {
    expect(toLibsqlFileUrl('/home/me/.ancstra/families/family-1.sqlite')).toBe(
      'file:/home/me/.ancstra/families/family-1.sqlite',
    );
  });

  it('keeps a Windows path with drive letter and backslashes as is', () => {
    expect(toLibsqlFileUrl('C:\\Users\\name\\.ancstra\\families\\family-1.sqlite')).toBe(
      'file:C:\\Users\\name\\.ancstra\\families\\family-1.sqlite',
    );
  });

  it('escapes characters the libsql URI parser would interpret', () => {
    expect(toLibsqlFileUrl('/tmp/a%b#c?d/e.sqlite')).toBe('file:/tmp/a%25b%23c%3Fd/e.sqlite');
    expect(toLibsqlFileUrl('C:\\Users\\50%\\x.sqlite')).toBe('file:C:\\Users\\50%25\\x.sqlite');
  });
});
