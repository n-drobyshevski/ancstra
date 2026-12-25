import { describe, it, expect } from 'vitest';
import { generateBlockingKey, findCandidateBlocks } from '../scoring/blocking';

/** The surname normalisation blocking.ts used before Unicode support. */
function legacyNormaliseSurname(surname: string): string {
  return surname
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

describe('generateBlockingKey — Cyrillic surnames', () => {
  it('produces a non-empty key for a Cyrillic surname', () => {
    expect(generateBlockingKey('Дробышевский', 18501215)).toBe('дробышевский_185');
  });

  it('gives the same key for case and ё variants', () => {
    const keys = ['Дробышевский', 'ДРОБЫШЕВСКИЙ', 'Дробышёвский'].map((s) =>
      generateBlockingKey(s, 18700101),
    );
    expect(new Set(keys)).toEqual(new Set(['дробышевский_187']));
  });

  it('keeps й, ў and і in the key', () => {
    expect(generateBlockingKey('Андрейчик', null)).toBe('андрейчик_???');
    expect(generateBlockingKey('Драбышэўскі', null)).toBe('драбышэўскі_???');
    expect(generateBlockingKey('Драбышэўскі', null)).not.toBe(
      generateBlockingKey('Драбышэускі', null),
    );
  });

  it('separates different Cyrillic surnames (no collapse into one empty block)', () => {
    expect(generateBlockingKey('Дробышевский', 18700101)).not.toBe(
      generateBlockingKey('Муха', 18700101),
    );
  });

  it('drops punctuation and spaces in compound Cyrillic surnames', () => {
    expect(generateBlockingKey('Римский-Корсаков', 18400101)).toBe('римскийкорсаков_184');
  });

  it('does not transliterate (Cyrillic and Latin spellings stay in separate blocks)', () => {
    expect(generateBlockingKey('Дробышевский', 18700101)).not.toBe(
      generateBlockingKey('Drobyshevski', 18700101),
    );
  });
});

describe('findCandidateBlocks — Cyrillic surnames', () => {
  it('returns adjacent decades with the normalised Cyrillic key', () => {
    expect(findCandidateBlocks('Дробышёвский', 18501215)).toEqual([
      'дробышевский_184',
      'дробышевский_185',
      'дробышевский_186',
    ]);
  });

  it('returns a single wildcard block when birth date is null', () => {
    expect(findCandidateBlocks('ДРОБЫШЕВСКИЙ', null)).toEqual(['дробышевский_???']);
  });
});

describe('generateBlockingKey — Latin regression', () => {
  // Names whose key must not change relative to the pre-Unicode implementation.
  const latinNames = [
    'Smith', 'SMITH', 'smith', 'Van Der Berg', "O'Brien", 'Smith-Jones',
    'McDonald', 'José', 'Müller', 'Mueller', 'Dvořák', 'Żukowski', 'Nguyễn',
    'François', 'Ångström', 'Çelik', 'Brontë', 'de la Cruz', '  Smith  ', '',
  ];

  it.each(latinNames)('%j keeps its previous key', (surname) => {
    expect(generateBlockingKey(surname, 18501215)).toBe(
      `${legacyNormaliseSurname(surname)}_185`,
    );
    expect(findCandidateBlocks(surname, null)).toEqual([
      `${legacyNormaliseSurname(surname)}_???`,
    ]);
  });

  it('now keeps Latin letters without a decomposition instead of dropping them', () => {
    // Previously "Łukasiewicz" → "ukasiewicz" and "Ørsted" → "rsted".
    expect(generateBlockingKey('Łukasiewicz', null)).toBe('lukasiewicz_???');
    expect(generateBlockingKey('Ørsted', null)).toBe('orsted_???');
  });
});
