import { describe, it, expect } from 'vitest';
import {
  normalizeName,
  NAME_CHAR_FOLDS,
  NAME_CHAR_FOLD_PAIRS,
  sqlNameFoldExpr,
} from './name-normalize';
import * as sharedIndex from './index';

describe('normalizeName — Cyrillic', () => {
  it.each([
    ['Дробышевский', 'дробышевский'],
    ['ДРОБЫШЕВСКИЙ', 'дробышевский'],
    ['Дробышёвский', 'дробышевский'],
    ['Пётр', 'петр'],
    ['Петр', 'петр'],
    ['ПЁТР', 'петр'],
    ['Ёлкин', 'елкин'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeName(input)).toBe(expected);
  });

  it('keeps й (does not decompose to и)', () => {
    expect(normalizeName('Андрей')).toBe('андрей');
    expect(normalizeName('АНДРЕЙ')).toBe('андрей');
    expect(normalizeName('Андрей')).not.toBe(normalizeName('Андреи'));
  });

  it('keeps Belarusian ў and і', () => {
    expect(normalizeName('Драбышэўскі')).toBe('драбышэўскі');
    expect(normalizeName('ДРАБЫШЭЎСКІ')).toBe('драбышэўскі');
    expect(normalizeName('Драбышэўскі')).not.toBe(normalizeName('Драбышэускі'));
  });

  it('keeps Ukrainian ї, є, ґ, і', () => {
    expect(normalizeName('Їжак Єва Ґонта Іван')).toBe('їжак єва ґонта іван');
    expect(normalizeName('Їжак')).not.toBe(normalizeName('Іжак'));
  });

  it('recomposes decomposed input (NFD й, NFD ё)', () => {
    expect(normalizeName('Андрей'.normalize('NFD'))).toBe('андрей');
    expect(normalizeName('Пётр'.normalize('NFD'))).toBe('петр');
    expect(normalizeName('Драбышэўскі'.normalize('NFD'))).toBe('драбышэўскі');
  });

  it('leaves every Russian, Belarusian and Ukrainian letter except ё unchanged', () => {
    const alphabet =
      'абвгдеёжзийклмнопрстуфхцчшщъыьэюя' + // Russian
      'іўʼ' + // Belarusian extras
      'ґєії'; // Ukrainian extras
    const expected = alphabet.replace('ё', 'е');
    expect(normalizeName(alphabet)).toBe(expected);
    expect(normalizeName(alphabet.toUpperCase())).toBe(expected);
  });
});

describe('normalizeName — Latin', () => {
  it.each([
    ['Łukasz', 'lukasz'],
    ['ŁUKASZ', 'lukasz'],
    ['José', 'jose'],
    ['JOSÉ', 'jose'],
    ['Müller', 'muller'],
    ['Żółć', 'zolc'],
    ['Øvergaard', 'overgaard'],
    ['Straße', 'strasse'],
    ['Đorđević', 'dordevic'],
    ['Nguyễn', 'nguyen'],
    ['Smith', 'smith'],
    ["O'Brien", "o'brien"],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeName(input)).toBe(expected);
  });
});

describe('normalizeName — whitespace and edge cases', () => {
  it('collapses whitespace runs, tabs, newlines and NBSP', () => {
    expect(normalizeName('  Пётр \t\n Дробышевский\u00a0 ')).toBe('петр дробышевский');
  });

  it('returns empty string for empty, null and undefined', () => {
    expect(normalizeName('')).toBe('');
    expect(normalizeName('   ')).toBe('');
    expect(normalizeName(null)).toBe('');
    expect(normalizeName(undefined)).toBe('');
  });

  it('is idempotent', () => {
    for (const s of ['Пётр Дробышёвский', 'Łukasz José', 'Драбышэўскі', 'Андрей']) {
      expect(normalizeName(normalizeName(s))).toBe(normalizeName(s));
    }
  });

  it('keeps digits and punctuation', () => {
    expect(normalizeName('Иван-2 (мл.)')).toBe('иван-2 (мл.)');
  });
});

describe('fold tables', () => {
  it('every lower-case fold key appears in the SQL pairs', () => {
    const sqlFrom = new Set(NAME_CHAR_FOLD_PAIRS.map(([from]) => from));
    for (const key of Object.keys(NAME_CHAR_FOLDS)) {
      expect(sqlFrom.has(key)).toBe(true);
    }
  });

  it('every SQL pair agrees with normalizeName', () => {
    for (const [from, to] of NAME_CHAR_FOLD_PAIRS) {
      expect(normalizeName(from)).toBe(normalizeName(to));
    }
  });

  it('sqlNameFoldExpr nests one replace() per pair around the expression', () => {
    const expr = sqlNameFoldExpr('new.surname');
    expect(expr.match(/replace\(/g)).toHaveLength(NAME_CHAR_FOLD_PAIRS.length);
    expect(expr).toContain('new.surname');
    expect(expr).toContain(`'ё', 'е'`);
    expect(expr).toContain(`'Ё', 'Е'`);
  });
});

describe('exports', () => {
  it('is re-exported from the package index', () => {
    expect(sharedIndex.normalizeName).toBe(normalizeName);
  });
});
