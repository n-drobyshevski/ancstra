import type { SearchResult } from '@ancstra/research';
import { hostOf } from './link-display';

/** Profiles and videos of people living today, which share a surname with the family and little else. */
const TODAY = /(?:^|\.)(?:ok\.ru|ok-by\.ru|vk\.com|vk\.ru|facebook\.com|instagram\.com|tiktok\.com|youtube\.com|linkedin\.com|x\.com|t\.me|rutube\.ru)$/;

const plain = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

/** Words of the query besides the surname, cut so that "Любча" also matches "Любчи" and "Минск" "Минского". */
function otherWords(query: string, surnames: readonly string[]): string[] {
  const names = new Set(surnames.flatMap((s) => plain(s).split(/[\s-]+/)));
  return [...new Set((plain(query).match(/[\p{L}\d]+/gu) ?? []).filter((w) => w.length > 2 && !names.has(w)))]
    .map((w) => (/\d/.test(w) || w.length < 5 ? w : w.slice(0, Math.max(4, w.length - 2))));
}

/**
 * The engine's order, except that pages with more of the query's words, such as
 * the village or the year, come first, and social networks come last.
 */
export function rankResults<T extends Pick<SearchResult, 'title' | 'snippet' | 'url'>>(results: readonly T[], query: string, surnames: readonly string[]): T[] {
  const words = otherWords(query, surnames);
  const score = (r: T) => {
    const text = plain(`${r.title} ${r.snippet}`);
    return words.filter((w) => text.includes(w)).length - (TODAY.test(hostOf(r.url)) ? 100 : 0);
  };
  return results.map((r) => ({ r, s: score(r) })).sort((a, b) => b.s - a.s).map(({ r }) => r);
}
