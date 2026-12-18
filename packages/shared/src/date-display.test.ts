import { describe, it, expect } from 'vitest';
import { formatGenealogicalDate as f } from './date-display';

describe('formatGenealogicalDate (en)', () => {
  it.each([
    ['ABT 1905', 'about 1905'],
    ['BEF 1886', 'before 1886'],
    ['AFT 1900', 'after 1900'],
    ['EST 1870', 'estimated 1870'],
    ['CAL 1870', 'calculated 1870'],
    ['BET 1880 AND 1885', 'between 1880 and 1885'],
    ['15 MAR 1872', '15 Mar 1872'],
    ['MAR 1872', 'Mar 1872'],
    ['1905', '1905'],
    ['1872-03-15', '15 Mar 1872'],
    ['abt 1905', 'about 1905'],
    ['bet 1880 and 1885', 'between 1880 and 1885'],
    ['ABT 15 mar 1872', 'about 15 Mar 1872'],
    ['5 Sep 1900', '5 Sep 1900'],
    ['BET 12 JAN 1880 AND MAR 1885', 'between 12 Jan 1880 and Mar 1885'],
    ['  ABT   1905 ', 'about 1905'],
  ])('%s -> %s', (input, expected) => {
    expect(f(input, 'en')).toBe(expected);
  });
});

describe('formatGenealogicalDate (ru)', () => {
  it.each([
    ['ABT 1905', 'ок. 1905'],
    ['BEF 1886', 'до 1886'],
    ['AFT 1900', 'после 1900'],
    ['EST 1870', 'оценочно 1870'],
    ['CAL 1870', 'расчётно 1870'],
    ['BET 1880 AND 1885', 'между 1880 и 1885'],
    ['15 MAR 1872', '15 мар. 1872'],
    ['3 May 1872', '3 мая 1872'],
    ['MAY 1872', 'мая 1872'],
    ['1 FEB 1900', '1 февр. 1900'],
    ['1 SEP 1900', '1 сент. 1900'],
    ['1 nov 1900', '1 нояб. 1900'],
    ['ABT MAR 1872', 'ок. мар. 1872'],
  ])('%s -> %s', (input, expected) => {
    expect(f(input, 'ru')).toBe(expected);
  });

  it('accepts regional locale tags', () => {
    expect(f('ABT 1905', 'ru-RU')).toBe('ок. 1905');
  });

  it('covers all twelve months', () => {
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const ru = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
    months.forEach((m, i) => expect(f(`2 ${m} 1900`, 'ru')).toBe(`2 ${ru[i]} 1900`));
  });
});

describe('formatGenealogicalDate (robustness)', () => {
  it('falls back to English for unknown locales', () => {
    expect(f('ABT 1905', 'fr')).toBe('about 1905');
    expect(f('ABT 1905', '')).toBe('about 1905');
  });

  it('returns empty string for null and undefined', () => {
    expect(f(null, 'en')).toBe('');
    expect(f(undefined, 'ru')).toBe('');
  });

  it.each([
    'unknown',
    'ABT',
    'ABT foo',
    'BET 1880',
    'BET 1880 AND foo',
    '32 MAR 1872',
    '15 XXX 1872',
    '1872-13-01',
    'FROM 1900 TO 1910',
    'Spring 1900',
    '1900/01',
    '12',
  ])('returns %j unchanged', (input) => {
    expect(f(input, 'en')).toBe(input);
    expect(f(input, 'ru')).toBe(input);
  });

  it('never throws on odd input', () => {
    expect(() => f(42 as unknown as string, 'en')).not.toThrow();
    expect(() => f({} as unknown as string, null as unknown as string)).not.toThrow();
  });
});

describe('numeric dates', () => {
  it('reads dotted dates day first', () => {
    expect(f('29.02.1948', 'en')).toBe('29 Feb 1948');
    expect(f('03.04.1950', 'ru')).toBe('3 апр. 1950');
  });
  it('converts slashed dates only when the order is certain', () => {
    expect(f('29/02/1948', 'en')).toBe('29 Feb 1948');
    expect(f('02/29/1948', 'en')).toBe('29 Feb 1948');
    expect(f('03/04/1950', 'en')).toBe('03/04/1950');
  });
  it('leaves impossible numbers alone', () => {
    expect(f('31.13.1950', 'en')).toBe('31.13.1950');
    expect(f('ABT 29.02.1948', 'en')).toBe('about 29 Feb 1948');
  });
});

describe('typed qualifier words', () => {
  it('reads words the input accepts', () => {
    expect(f('before 1561', 'en')).toBe('before 1561');
    expect(f('до 1561', 'en')).toBe('before 1561');
    expect(f('около 1880', 'ru')).toBe('ок. 1880');
  });
});
