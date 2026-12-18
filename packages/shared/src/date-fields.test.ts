import { describe, it, expect } from 'vitest';
import { dateFieldsFromText, dateQualifierOf, modifierToQualifier } from './date-fields';

describe('dateFieldsFromText', () => {
  it('reads qualifiers in English and Russian into the stored modifier', () => {
    expect(dateFieldsFromText('1900').dateModifier).toBe('exact');
    expect(dateFieldsFromText('BEF 1900').dateModifier).toBe('before');
    expect(dateFieldsFromText('before 1900').dateModifier).toBe('before');
    expect(dateFieldsFromText('до 1900').dateModifier).toBe('before');
    expect(dateFieldsFromText('after 1900').dateModifier).toBe('after');
    expect(dateFieldsFromText('после 1900').dateModifier).toBe('after');
    expect(dateFieldsFromText('abt 1880').dateModifier).toBe('about');
    expect(dateFieldsFromText('около 1880').dateModifier).toBe('about');
    expect(dateFieldsFromText('c. 1880').dateModifier).toBe('about');
    expect(dateFieldsFromText('est 1880').dateModifier).toBe('estimated');
    expect(dateFieldsFromText('cal 1880').dateModifier).toBe('calculated');
  });

  it('fills sort and range fields', () => {
    expect(dateFieldsFromText('bet 1880 and 1890')).toEqual({
      dateOriginal: 'bet 1880 and 1890',
      dateSort: 18800101,
      dateModifier: 'between',
      dateEndSort: 18900101,
    });
    expect(dateFieldsFromText('before 1900')).toMatchObject({ dateSort: 19000101, dateEndSort: null });
  });

  it('clears everything for empty input, and keeps unreadable text as exact', () => {
    expect(dateFieldsFromText('')).toEqual({ dateOriginal: null, dateSort: null, dateModifier: null, dateEndSort: null });
    expect(dateFieldsFromText(null).dateOriginal).toBeNull();
    expect(dateFieldsFromText('spring')).toEqual({ dateOriginal: 'spring', dateSort: null, dateModifier: 'exact', dateEndSort: null });
  });
});

describe('dateQualifierOf / modifierToQualifier', () => {
  it('uses the input parser words', () => {
    expect(dateQualifierOf('before 1561')).toBe('BEF');
    expect(dateQualifierOf('до 1561 г.')).toBe('BEF');
    expect(dateQualifierOf('1561')).toBeNull();
    expect(dateQualifierOf('BEF 1561?')).toBe('BEF');
  });
  it('maps stored modifiers back', () => {
    expect(modifierToQualifier('before')).toBe('BEF');
    expect(modifierToQualifier('exact')).toBeNull();
    expect(modifierToQualifier(null)).toBeUndefined();
  });
});
