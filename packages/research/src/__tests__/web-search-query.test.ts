import { describe, expect, it } from 'vitest';
import { buildGenealogyQuery, findSurnames, quotedWords, quoteSurnames } from '../providers/web-search/query';

const named = (text: string, ...surnames: string[]) => findSurnames(text, surnames).map(([a, b]) => text.slice(a, b));

describe('buildGenealogyQuery', () => {
  it('puts only the surname in quotes for a Cyrillic name and adds no English word', () => {
    expect(buildGenealogyQuery({ givenName: 'Иван', surname: 'Вербицкий', birthYear: 1862, birthPlace: 'Любча' }))
      .toBe('"Вербицкий" Иван 1862 Любча');
  });

  it('keeps the quoted full name for a Latin name', () => {
    expect(buildGenealogyQuery({ givenName: 'John', surname: 'Exampleson', birthYear: 1820 })).toBe('"John Exampleson" genealogy 1820');
    expect(buildGenealogyQuery({ surname: 'Exampleson' })).toBe('"Exampleson" genealogy');
  });

  it('sends typed text as it is', () => {
    expect(buildGenealogyQuery({ freeText: ' "Вербицкий" ревизская сказка ' })).toBe('"Вербицкий" ревизская сказка');
    expect(buildGenealogyQuery({})).toBe('');
  });
});

describe('findSurnames', () => {
  it('finds case and gender forms of a Russian surname', () => {
    expect(named('Анна Вербицкая, дочь Ивана Вербицкого, из рода Вербицких', 'Вербицкий')).toEqual(['Вербицкая', 'Вербицкого', 'Вербицких']);
    expect(named('Мария Иванова и Пётр Ивановым', 'Иванов')).toEqual(['Иванова', 'Ивановым']);
    expect(named('семён кулеша', 'Кулеша')).toEqual(['кулеша']);
  });

  it('ignores accents, ё and case', () => {
    expect(named('Józef Wołłowicz', 'Wollowicz')).toEqual(['Wołłowicz']);
    expect(named('Kowalska, KOWALSKI', 'Kowalski')).toEqual(['Kowalska', 'KOWALSKI']);
    expect(named('Семен Королев', 'Королёв')).toEqual(['Королев']);
  });

  it('does not match inside other words', () => {
    expect(named('Подвербицкий, лисица, полиса', 'Вербицкий', 'Лис')).toEqual([]);
    expect(named('Holmes, Holmström, the Holms', 'Holm')).toEqual(['Holms']);
    expect(named('anything', '', ' ')).toEqual([]);
  });
});

describe('quotes', () => {
  it('reads the single words in quotes of any kind', () => {
    expect(quotedWords('"Вербицкий" «Любча» "Иван Вербицкий" 1862')).toEqual(['Вербицкий', 'Любча']);
    expect(quotedWords('Вербицкий')).toEqual([]);
  });

  it('puts known surnames in quotes, unless the query has quotes already', () => {
    expect(quoteSurnames('вербицкий Любча', ['Вербицкий'])).toBe('"вербицкий" Любча');
    expect(quoteSurnames('"Любча" Вербицкий', ['Вербицкий'])).toBe('"Любча" Вербицкий');
    expect(quoteSurnames('Любча 1862', ['Вербицкий'])).toBe('Любча 1862');
  });
});
