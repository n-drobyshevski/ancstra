/** Which surnames count as one on the map. The tree keeps every spelling as it is written. */
import { jaroWinkler } from '@ancstra/matching';
import type { MapPerson } from './map-data';

const fold = (surname: string) => surname.trim().toLocaleLowerCase().replaceAll('ё', 'е');

/**
 * One key for a man's and a woman's form of a surname: Ковалёв and Ковалёва,
 * Дробинский and Дробинская, Kowalski and Kowalska.
 */
export function surnameKey(surname: string): string {
  return fold(surname)
    .replace(/(ск|цк|зк)ая$/u, '$1ий')
    .replace(/(ов|ев|ин|ын)а$/u, '$1')
    .replace(/(sk|ck|dzk)a$/u, '$1i')
    .replace(/(sk|tsk)(aya|aia)$/u, '$1y')
    .replace(/(ov|ev|yov)a$/u, '$1');
}

/** By surname key: the set that an editor put the spelling in. */
export type SurnameSets = Readonly<Record<string, string>>;

/** The same for every spelling of one surname. */
export function surnameId(surname: string, sets: SurnameSets): string {
  const key = surnameKey(surname);
  return sets[key] ?? key;
}

/** Of the spellings, the commonest first: the man's form when somebody has it, since the woman's is made from it. */
export const mainForm = (forms: readonly string[]): string => forms.find((f) => fold(f) === surnameKey(f)) ?? forms[0]!;

/**
 * The sets after `keys` became one: exactly these, so whoever was joined with
 * the first of them and isn't named leaves. A surname is in one set, and one
 * that is left alone in its set doesn't need it.
 */
export function withSet(sets: SurnameSets, keys: readonly string[], newId: string): SurnameSets {
  const own = sets[keys[0]!];
  const left = Object.entries(sets).filter(([key, id]) => id !== own && !keys.includes(key));
  return Object.fromEntries([
    ...left.filter(([, id]) => left.filter(([, other]) => other === id).length > 1),
    ...(keys.length > 1 ? keys.map((key) => [key, own ?? newId] as const) : []),
  ]);
}

export interface Spelling {
  key: string;
  name: string;
  people: number;
  setId: string | null;
}

/** Every surname in the tree once, the commonest first. */
export function listSpellings(people: Readonly<Record<string, MapPerson>>, sets: SurnameSets): Spelling[] {
  const forms = new Map<string, Map<string, number>>();
  for (const { surname } of Object.values(people)) {
    if (!surname) continue;
    const key = surnameKey(surname);
    const counts = forms.get(key) ?? new Map<string, number>();
    counts.set(surname, (counts.get(surname) ?? 0) + 1);
    forms.set(key, counts);
  }
  return [...forms]
    .map(([key, counts]) => {
      const byCount = [...counts].sort((a, b) => b[1] - a[1]);
      return { key, name: mainForm(byCount.map(([f]) => f)), people: byCount.reduce((n, [, c]) => n + c, 0), setId: sets[key] ?? null };
    })
    .sort((a, b) => b.people - a.people || a.name.localeCompare(b.name));
}

const LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'e', ж: 'z', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'a', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ў: 'v', ф: 'f', х: 'h', ц: 'c',
  ч: 'c', ш: 's', щ: 's', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'u', я: 'a',
};

/**
 * Roughly how a surname sounds, the same for the Russian, Belarusian, Polish
 * and English way to write it. Only good enough to put likely matches first.
 */
function sound(surname: string): string {
  return fold(surname)
    .replaceAll('ł', 'l')
    .normalize('NFD').replace(/(?<![а-я])\p{M}/gu, '').normalize('NFC')
    .replace(/[а-яєіїґў]/gu, (c) => LATIN[c] ?? '')
    .replace(/shch|szcz/g, 's').replace(/sh|sz|sch/g, 's').replace(/cz|tch/g, 'c').replace(/zh|rz/g, 'z')
    .replace(/ch|kh/g, 'h').replace(/ts|tz/g, 'c').replace(/y[ao]|i[ao]/g, 'a').replace(/[yi]u/g, 'u').replace(/[yi]e/g, 'e')
    .replace(/w/g, 'v').replace(/g/g, 'h').replace(/[yj]/g, 'i').replace(/o/g, 'a').replace(/ck/g, 'k')
    .replace(/[^a-z]/g, '')
    .replace(/(.)\1+/g, '$1')
    .replace(/(av|ev|in|[aeiu])$/, '');
}

const ALIKE = 0.87;

/** 0 when two surnames don't resemble each other; the higher the closer. */
export function likeness(a: string, b: string): number {
  const [x, y] = [sound(a), sound(b)];
  if (!x || !y) return 0;
  const score = x === y ? 1 : jaroWinkler(x, y);
  return score >= ALIKE ? score : 0;
}
