import { describe, it, expect } from 'vitest';
import { computeMatchScore, type MatchInput } from '../scoring/composite-scorer';
import { jaroWinkler } from '../algorithms/jaro-winkler';

function nameScore(localName: string, externalName: string): number {
  const input: MatchInput = {
    localName,
    externalName,
    localBirthDate: null,
    externalBirthDate: null,
    localBirthPlace: null,
    externalBirthPlace: null,
    localDeathDate: null,
    externalDeathDate: null,
  };
  return computeMatchScore(input).components.name;
}

describe('jaroWinkler — baseline behaviour (unchanged)', () => {
  it('is already case-insensitive for Cyrillic', () => {
    expect(jaroWinkler('Петр', 'ПЕТР')).toBe(1);
  });

  it('is sensitive to ё on its own (normalisation happens in the scorer)', () => {
    expect(jaroWinkler('Пётр', 'Петр')).toBeLessThan(1);
  });
});

describe('computeMatchScore — name normalisation', () => {
  it('treats ё and е as the same letter', () => {
    expect(nameScore('Пётр Дробышевский', 'Петр Дробышевский')).toBe(1);
    expect(nameScore('Пётр Дробышёвский', 'Петр Дробышевский')).toBe(1);
  });

  it('ignores case in Cyrillic names', () => {
    expect(nameScore('Пётр Дробышевский', 'ПЁТР ДРОБЫШЕВСКИЙ')).toBe(1);
    expect(nameScore('Пётр Дробышевский', 'ПЕТР ДРОБЫШЁВСКИЙ')).toBe(1);
  });

  it('folds Latin diacritics', () => {
    expect(nameScore('José García', 'Jose Garcia')).toBe(1);
    expect(nameScore('Łukasz Nowak', 'Lukasz Nowak')).toBe(1);
  });

  it('ignores extra whitespace', () => {
    expect(nameScore('  Пётр   Дробышевский ', 'Петр Дробышевский')).toBe(1);
  });

  it('keeps й distinct from и (Андрей vs Андреи scores below 1)', () => {
    expect(nameScore('Андрей Дробышевский', 'Андреи Дробышевский')).toBeLessThan(1);
  });

  it('keeps ў distinct from у', () => {
    expect(nameScore('Пятро Драбышэўскі', 'Пятро Драбышэускі')).toBeLessThan(1);
  });

  it('still separates different people', () => {
    expect(nameScore('Пётр Дробышевский', 'Алексей Муха')).toBeLessThan(0.7);
  });

  it('returns 0 for empty names', () => {
    expect(nameScore('', 'Петр Дробышевский')).toBe(0);
  });

  it('scores a ё-variant as a full name match alongside dates and places', () => {
    const input: MatchInput = {
      localName: 'Пётр Дробышевский',
      externalName: 'Петр Дробышевский',
      localBirthDate: 18700101,
      externalBirthDate: 18700101,
      localBirthPlace: 'Костюковка',
      externalBirthPlace: 'Костюковка',
      localDeathDate: null,
      externalDeathDate: null,
    };
    expect(computeMatchScore(input).components.name).toBe(1);
  });
});
