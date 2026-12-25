import { describe, it, expect } from 'vitest';
import { parseDateInput } from './date-input';
import { parseDateToSort } from './dates';
import { formatGenealogicalDate } from './date-display';

describe('parseDateInput', () => {
  it.each([
    ['1872', '1872', 18720101],
    ['Mar 1872', 'Mar 1872', 18720301],
    ['march 1872', 'Mar 1872', 18720301],
    ['15 Mar 1872', '15 Mar 1872', 18720315],
    ['15 MARCH 1872', '15 Mar 1872', 18720315],
    ['March 15, 1872', '15 Mar 1872', 18720315],
    ['1872-03-15', '15 Mar 1872', 18720315],
    ['1872-03', 'Mar 1872', 18720301],
    ['15.03.1872', '15 Mar 1872', 18720315],
    ['03.1872', 'Mar 1872', 18720301],
    ['29/02/1948', '29 Feb 1948', 19480229],
    ['02/29/1948', '29 Feb 1948', 19480229],
    ['15 марта 1872', '15 Mar 1872', 18720315],
    ['март 1872', 'Mar 1872', 18720301],
    ['1 мая 1901 г.', '1 May 1901', 19010501],
    ['  1872  ', '1872', 18720101],
  ])('reads %s as %s', (input, value, sort) => {
    const r = parseDateInput(input);
    expect(r?.value).toBe(value);
    expect(r?.sort).toBe(sort);
    expect(r?.qualifier).toBeNull();
  });

  it.each([
    ['abt 1850', 'ABT 1850'],
    ['About 1850', 'ABT 1850'],
    ['c. 1850', 'ABT 1850'],
    ['ca 1850', 'ABT 1850'],
    ['~1850', 'ABT 1850'],
    ['около 1850', 'ABT 1850'],
    ['ок. 1850', 'ABT 1850'],
    ['bef 1900', 'BEF 1900'],
    ['before 3 Jan 1900', 'BEF 3 Jan 1900'],
    ['до 1900', 'BEF 1900'],
    ['<1900', 'BEF 1900'],
    ['aft 1900', 'AFT 1900'],
    ['после 1900', 'AFT 1900'],
    ['est 1820', 'EST 1820'],
    ['cal 1820', 'CAL 1820'],
    ['ABT 1850', 'ABT 1850'],
  ])('reads qualifier %s as %s', (input, value) => {
    expect(parseDateInput(input)?.value).toBe(value);
  });

  it.each([
    ['bet 1850 and 1855', 'BET 1850 AND 1855'],
    ['between Mar 1850 and 1855', 'BET Mar 1850 AND 1855'],
    ['между 1850 и 1855', 'BET 1850 AND 1855'],
    ['1850-1855', 'BET 1850 AND 1855'],
    ['1850 – 1855', 'BET 1850 AND 1855'],
  ])('reads range %s as %s', (input, value) => {
    const r = parseDateInput(input);
    expect(r?.value).toBe(value);
    expect(r?.qualifier).toBe('BET');
    expect(r?.endSort).toBe(18550101);
  });

  it.each([
    [''],
    ['   '],
    ['yesterday'],
    ['31 Feb 1900'],
    ['29 Feb 1900'],
    ['13.13.1900'],
    ['03/04/1950'],
    ['1855-1850'],
    ['abt'],
    ['Ma 1872'],
    ['99'],
  ])('rejects %j', (input) => {
    expect(parseDateInput(input)).toBeNull();
  });

  it('produces strings the display formatter understands', () => {
    for (const input of ['abt 15 марта 1872', 'bet 1850 and 1855', 'bef Mar 1900', '1872']) {
      const value = parseDateInput(input)!.value;
      expect(formatGenealogicalDate(value, 'en')).not.toBe(value === '1872' ? '' : value);
    }
    expect(formatGenealogicalDate(parseDateInput('около 1850')!.value, 'ru')).toBe('ок. 1850');
  });
});

describe('parseDateToSort with qualified dates', () => {
  it('sorts qualified and numeric dates', () => {
    expect(parseDateToSort('ABT 1850')).toBe(18500101);
    expect(parseDateToSort('BET 1850 AND 1855')).toBe(18500101);
    expect(parseDateToSort('15.03.1872')).toBe(18720315);
    expect(parseDateToSort('15 Mar 1872')).toBe(18720315);
    expect(parseDateToSort('nonsense')).toBeNull();
  });
});
