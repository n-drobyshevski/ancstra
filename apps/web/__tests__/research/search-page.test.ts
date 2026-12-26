/** What the search page suggests, how it orders results, and what it guesses about selected words. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';

vi.mock('@/lib/db-singleton', () => ({ getCentralDb: async () => ({}) }));
vi.mock('@/lib/auth/living-threshold', () => ({ getLivingThreshold: async () => 100 }));

import { rankResults } from '@/lib/research/rank-results';
import { masculineSurname, searchIdeas } from '@/lib/research/search-ideas';
import { getSearchPerson, suggestSearches } from '@/lib/research/search-person';
import { suggestFactType } from '@/lib/research/suggest-fact-type';
import { openTestFamilyDb, type TestFamilyDb } from '../helpers/family-db';

describe('searchIdeas', () => {
  const ideas = searchIdeas({
    names: [{ given: 'Пётр Семёнович', surname: 'Вербицкий' }, { given: 'Piotr', surname: 'Wierzbicki' }],
    sex: 'M', birthYear: 1862, places: ['Любча, Новогрудский уезд, Минская губерния'],
  });

  it('asks for the surname with one or two details, and the forum for the surname alone', () => {
    expect(ideas[0]).toEqual({ query: '"Вербицкий" Пётр 1862 Любча' });
    expect(ideas).toContainEqual({ query: '"Вербицкий"', sources: 'domain_search' });
    expect(ideas).toContainEqual({ query: '"Wierzbicki" Любча' });
    expect(ideas.some((i) => i.query.includes('губерния'))).toBe(false);
  });
  it('adds the family form of a woman’s surname', () => {
    expect(searchIdeas({ names: [{ given: 'Анна', surname: 'Вербицкая' }], sex: 'F', places: [] }).map((i) => i.query)).toContain('"Вербицкий" Анна');
    expect(['Петрова', 'Лядская', 'Wierzbicka', 'Коваль', 'Вербицкий'].map(masculineSurname)).toEqual(['Петров', 'Лядский', 'Wierzbicki', null, null]);
  });
  it('has nothing to suggest without a surname', () => {
    expect(searchIdeas({ names: [{ given: 'Анна', surname: ' ' }], sex: 'F', places: ['Любча'] })).toEqual([]);
  });
});

describe('getSearchPerson', () => {
  let t: TestFamilyDb;
  beforeEach(async () => { t = await openTestFamilyDb(); await t.person('p', 'Пётр', 'Вербицкий'); });
  afterEach(() => t.close());
  const log = (id: string, query: string, at: number) => t.db.run(sql`
    INSERT INTO search_attempts (id, person_id, query, provider_kind, outcome, searched_at, created_by, created_at, updated_at)
    VALUES (${id}, 'p', ${query}, 'other', 'not_found', ${at}, 'u', ${at}, ${at})`);

  it('marks the ideas that were already searched and lists the rest of the log', async () => {
    await log('a', 'вербицкий пётр', Date.UTC(2026, 0, 5));
    await log('b', 'Вербицкие Минск', Date.UTC(2026, 0, 6));
    const person = (await getSearchPerson(t.db as never, 'p', 100))!;
    expect(person.ideas[0]).toMatchObject({ query: '"Вербицкий" Пётр', last: { outcome: 'not_found' } });
    expect(person.earlier.map((s) => s.query)).toEqual(['Вербицкие Минск']);
    const forAssistant = (await suggestSearches(t.db as never, 'p', 'f'))!;
    expect(forAssistant[0]).toEqual({ query: '"Вербицкий" Пётр', lastSearched: { on: '2026-01-05', outcome: 'not_found' } });
    expect(forAssistant).toContainEqual({ query: '"Вербицкий"', providers: ['domain_search'] });
  });

  it('suggests nothing about somebody who may be alive', async () => {
    await t.db.run(sql`UPDATE persons SET is_living = 1 WHERE id = 'p'`);
    expect(await getSearchPerson(t.db as never, 'p', 100)).toMatchObject({ living: true, ideas: [], links: {} });
    expect(await suggestSearches(t.db as never, 'p', 'f')).toEqual([]);
    expect(await suggestSearches(t.db as never, 'nobody', 'f')).toBeNull();
  });
});

describe('rankResults', () => {
  const page = (url: string, title: string, snippet = '') => ({ url, title, snippet });
  it('puts pages naming the village first and social networks last', () => {
    const order = rankResults([
      page('https://vk.com/id1', 'Вербицкий Любча 1862'),
      page('https://a.example.org/', 'Вербицкий, стоматолог'),
      page('https://b.example.org/', 'Вербицкие', 'из деревни Любчи'),
    ], '"Вербицкий" Любча 1862', ['Вербицкий']).map((r) => r.url);
    expect(order).toEqual(['https://b.example.org/', 'https://a.example.org/', 'https://vk.com/id1']);
  });
  it('keeps the engine’s order between equals', () => {
    const rows = [page('https://a.example.org/', 'Один'), page('https://b.example.org/', 'Два')];
    expect(rankResults(rows, '"Вербицкий"', ['Вербицкий'])).toEqual(rows);
  });
});

describe('suggestFactType', () => {
  it.each([
    ['12 марта 1870', 'родился ', 'birth_date'],
    ['деревня Любча', 'родился в 1870 г. ', 'birth_place'],
    ['4 мая 1912', 'Родился в Любче. Умер ', 'death_date'],
    ['1890', 'Married ', 'marriage_date'],
    ['Семён', 'отец ', 'parent_name'],
    ['Agata', 'żona ', 'spouse_name'],
    ['Метрическая книга', '', null],
    ['Любча', 'Он умер. Сказка ', null],
  ])('reads "%s" after "%s" as %s', (selection, before, type) => {
    expect(suggestFactType(selection, before)).toBe(type);
  });
});
