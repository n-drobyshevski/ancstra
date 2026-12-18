import { describe, it, expect } from 'vitest';
import { resolveName } from '../../facts/name-from-facts';
import { LIKELY_DUPLICATE_SCORE, STRONG_DUPLICATE_SCORE, scoreFactsheetAgainstPerson, type PersonRecord } from '../../factsheets/duplicate-check';

/**
 * Invented pairs of (facts of a factsheet, a person in the tree), each
 * labelled same person or not. The old scorer is copied below as `oldScore`
 * so the new one is measured against what it replaces.
 */
type Facts = Array<[string, string]>;
interface Pair {
  id: string;
  same: boolean;
  facts: Facts;
  person: PersonRecord;
}

const person = (givenName: string, surname: string, p: Partial<PersonRecord> = {}): PersonRecord => ({
  givenName, surname, sex: 'U', birthDate: null, deathDate: null, birthPlace: null, ...p,
});
const gs = (given: string, surname: string): Facts => [['given_name', given], ['surname', surname]];

const PAIRS: Pair[] = [
  // ---- the same person
  { id: 'same-exact-latin', same: true, facts: [...gs('Pyotr Sergeevich', 'Testov'), ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Pyotr Sergeevich', 'Testov', { birthDate: '1850', birthPlace: 'Testovka' }) },
  { id: 'same-exact-with-death', same: true, facts: [...gs('Anna', 'Nowak'), ['birth_date', '1890'], ['death_date', '1960'], ['birth_place', 'Krakow']], person: person('Anna', 'Nowak', { birthDate: '1890', deathDate: '1960', birthPlace: 'Krakow' }) },
  { id: 'same-name-and-birth-only', same: true, facts: [...gs('Maria', 'Sidorova'), ['birth_date', '1862']], person: person('Maria', 'Sidorova', { birthDate: '1862' }) },
  { id: 'same-slashed-name', same: true, facts: [['name', 'Maria /Wisniewska/'], ['birth_date', '1871'], ['death_date', '1940']], person: person('Maria', 'Wisniewska', { birthDate: '1871', deathDate: '1940' }) },
  { id: 'same-cyrillic-yo-and-place-prefix', same: true, facts: [...gs('Пётр Сергеевич', 'Тестов'), ['birth_date', '1850'], ['birth_place', 'д. Тестовка']], person: person('Петр Сергеевич', 'Тестов', { birthDate: '1850', birthPlace: 'Тестовка' }) },
  { id: 'same-cyrillic-exact', same: true, facts: [...gs('Иван Петрович', 'Тестов'), ['birth_date', '1848'], ['birth_place', 'Тестовка']], person: person('Иван Петрович', 'Тестов', { birthDate: '1848', birthPlace: 'Тестовка' }) },
  { id: 'same-reordered-latin', same: true, facts: [['name', 'Testov Pyotr'], ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Pyotr', 'Testov', { birthDate: '1850', birthPlace: 'Testovka' }) },
  { id: 'same-reordered-cyrillic-with-patronymic', same: true, facts: [['name', 'Тестов Пётр Сергеевич'], ['birth_date', '1850']], person: person('Пётр Сергеевич', 'Тестов', { birthDate: '1850' }) },
  { id: 'same-sheet-without-patronymic', same: true, facts: [...gs('Pyotr', 'Testov'), ['birth_date', '1850']], person: person('Pyotr Sergeevich', 'Testov', { birthDate: '1850' }) },
  { id: 'same-tree-without-patronymic', same: true, facts: [...gs('Ivan Petrovich', 'Sidorov'), ['birth_date', '1860']], person: person('Ivan', 'Sidorov', { birthDate: '1860' }) },
  { id: 'same-cyrillic-without-patronymic', same: true, facts: [...gs('Анна', 'Тестова'), ['birth_date', '1880'], ['sex', 'F']], person: person('Анна Ивановна', 'Тестова', { sex: 'F', birthDate: '1880' }) },
  { id: 'same-spelling-alexander', same: true, facts: [...gs('Alexander', 'Kowalski'), ['birth_date', '1872'], ['birth_place', 'Lublin']], person: person('Aleksander', 'Kowalsky', { birthDate: '1872', birthPlace: 'Lublin' }) },
  { id: 'same-spelling-katharina', same: true, facts: [...gs('Katharina', 'Nowak'), ['birth_date', '1890']], person: person('Katarina', 'Novak', { birthDate: '1890' }) },
  { id: 'same-spelling-cyrillic', same: true, facts: [...gs('Григорий', 'Тестов'), ['birth_date', '1855']], person: person('Григорій', 'Тестов', { birthDate: '1855' }) },
  { id: 'same-spelling-polish-piotr', same: true, facts: [...gs('Piotr', 'Zielinski'), ['birth_date', '1860'], ['birth_place', 'Wilno']], person: person('Pyotr', 'Zielinski', { birthDate: '1860', birthPlace: 'Wilno' }) },
  { id: 'same-diacritics', same: true, facts: [...gs('Maria', 'Wiśniewska'), ['birth_date', '1871']], person: person('Maria', 'Wisniewska', { birthDate: '1871' }) },
  { id: 'same-year-off-by-one', same: true, facts: [...gs('Olga', 'Sidorova'), ['birth_date', '1851']], person: person('Olga', 'Sidorova', { birthDate: '1850' }) },
  { id: 'same-approximate-date', same: true, facts: [...gs('Stepan', 'Testov'), ['birth_date', 'abt 1850']], person: person('Stepan', 'Testov', { birthDate: '12 May 1851' }) },
  { id: 'same-full-date-vs-year', same: true, facts: [...gs('Stepan', 'Probnov'), ['birth_date', '12 May 1850']], person: person('Stepan', 'Probnov', { birthDate: 'abt 1850' }) },
  { id: 'same-birth-place-recorded-differently', same: true, facts: [...gs('Jan', 'Nowak'), ['birth_date', '1850'], ['death_date', '1920'], ['birth_place', 'Wilno']], person: person('Jan', 'Nowak', { birthDate: '1850', deathDate: '1920', birthPlace: 'Krakow' }) },
  // ---- different people
  { id: 'diff-namesake-decades-apart', same: false, facts: [...gs('Ivan', 'Testov'), ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Ivan', 'Testov', { birthDate: '1890', birthPlace: 'Zelenka' }) },
  { id: 'diff-father-son-same-village', same: false, facts: [...gs('Ivan', 'Testov'), ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Ivan', 'Testov', { birthDate: '1875', birthPlace: 'Testovka' }) },
  { id: 'diff-father-son-cyrillic', same: false, facts: [...gs('Иван', 'Тестов'), ['birth_date', '1850'], ['birth_place', 'д. Тестовка']], person: person('Иван', 'Тестов', { birthDate: '1876', birthPlace: 'Тестовка' }) },
  { id: 'diff-father-son-patronymics', same: false, facts: [...gs('Ivan Petrovich', 'Testov'), ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Ivan Ivanovich', 'Testov', { birthDate: '1875', birthPlace: 'Testovka' }) },
  { id: 'diff-aunt-niece-cyrillic', same: false, facts: [...gs('Анна', 'Тестова'), ['birth_date', '1850'], ['birth_place', 'Тестовка']], person: person('Анна', 'Тестова', { birthDate: '1900', birthPlace: 'Тестовка' }) },
  { id: 'diff-same-year-other-place', same: false, facts: [...gs('Anna', 'Nowak'), ['birth_date', '1890'], ['birth_place', 'Krakow']], person: person('Anna', 'Nowak', { birthDate: '1890', birthPlace: 'Lublin' }) },
  { id: 'diff-same-year-other-place-2', same: false, facts: [...gs('Mikhail', 'Sidorov'), ['birth_date', '1850'], ['birth_place', 'Zelenka']], person: person('Mikhail', 'Sidorov', { birthDate: '1850', birthPlace: 'Testovka' }) },
  { id: 'diff-other-patronymic-same-year-village', same: false, facts: [...gs('Ivan Petrovich', 'Testov'), ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Ivan Sergeevich', 'Testov', { birthDate: '1850', birthPlace: 'Testovka' }) },
  { id: 'diff-brothers-same-year-village', same: false, facts: [...gs('Pyotr', 'Testov'), ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Ivan', 'Testov', { birthDate: '1850', birthPlace: 'Testovka' }) },
  { id: 'diff-other-sex', same: false, facts: [...gs('Alexandr', 'Testov'), ['sex', 'M'], ['birth_date', '1880']], person: person('Alexandra', 'Testova', { sex: 'F', birthDate: '1880' }) },
  { id: 'diff-same-name-other-death', same: false, facts: [...gs('Pyotr', 'Probnov'), ['birth_date', '1850'], ['death_date', '1900']], person: person('Pyotr', 'Probnov', { birthDate: '1850', deathDate: '1950' }) },
  { id: 'diff-clearly-different', same: false, facts: [...gs('Pyotr', 'Testov'), ['birth_date', '1850'], ['birth_place', 'Testovka']], person: person('Olga', 'Sidorova', { birthDate: '1861', birthPlace: 'Zelenka' }) },
  { id: 'diff-clearly-different-cyrillic', same: false, facts: [...gs('Пётр', 'Тестов'), ['birth_date', '1850']], person: person('Мария', 'Сидорова', { birthDate: '1850' }) },
  { id: 'diff-same-surname-other-given', same: false, facts: [...gs('Maria', 'Nowak'), ['birth_date', '1890'], ['birth_place', 'Krakow']], person: person('Jan', 'Nowak', { birthDate: '1890', birthPlace: 'Krakow' }) },
  { id: 'diff-name-only', same: false, facts: gs('Ivan', 'Probnov'), person: person('Ivan', 'Probnov', { birthDate: '1870', birthPlace: 'Zelenka' }) },
  { id: 'diff-no-overlap', same: false, facts: [...gs('Stepan', 'Kowalski'), ['birth_date', '1862']], person: person('Franciszek', 'Wisniewski', { birthDate: '1862' }) },
];

// ---- the scorer this replaces (copied from the previous duplicate-check.ts)
function oldScore(pair: Pair): number {
  const facts = pair.facts.map(([factType, factValue]) => ({ factType, factValue }));
  const map = new Map<string, string>();
  for (const f of facts) if (!map.has(f.factType)) map.set(f.factType, f.factValue);
  const resolved = resolveName(facts);
  const name = resolved ? `${resolved.givenName} ${resolved.surname}`.trim().replace(/\s+/g, ' ') || undefined : undefined;
  const c = pair.person;
  let score = 0;
  const fullName = `${c.givenName} ${c.surname}`.toLowerCase().trim();
  if (name) {
    const n = name.toLowerCase().trim();
    if (fullName === n) score += 0.4;
    else if (fullName.includes(n) || n.includes(fullName)) score += 0.25;
  }
  const birth = map.get('birth_date');
  if (birth && c.birthDate && (c.birthDate.includes(birth) || birth.includes(c.birthDate))) score += 0.25;
  const death = map.get('death_date');
  if (death && c.deathDate && (c.deathDate.includes(death) || death.includes(c.deathDate))) score += 0.15;
  const place = map.get('birth_place');
  if (place && c.birthPlace) {
    const a = place.toLowerCase().trim();
    const b = c.birthPlace.toLowerCase().trim();
    if (b.includes(a) || a.includes(b)) score += 0.2;
  }
  return Math.min(score, 1);
}

const newScore = (pair: Pair) => scoreFactsheetAgainstPerson(pair.facts.map(([factType, factValue]) => ({ factType, factValue })), pair.person);

function metrics(score: (p: Pair) => number, threshold = LIKELY_DUPLICATE_SCORE) {
  let tp = 0, fp = 0, fn = 0;
  for (const p of PAIRS) {
    const predicted = score(p) >= threshold;
    if (predicted && p.same) tp++;
    else if (predicted && !p.same) fp++;
    else if (!predicted && p.same) fn++;
  }
  return { tp, fp, fn, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1) };
}

describe('person matching fixture', () => {
  it('has at least 30 labelled pairs, both labels', () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(30);
    expect(PAIRS.some((p) => p.same)).toBe(true);
    expect(PAIRS.some((p) => !p.same)).toBe(true);
    expect(new Set(PAIRS.map((p) => p.id)).size).toBe(PAIRS.length);
  });

  it('the new scorer is no worse than the old on precision and recall, and better on one', () => {
    const o = metrics(oldScore);
    const n = metrics((p) => newScore(p).score);
    const row = (label: string, m: typeof o) => `${label.padEnd(4)} TP ${m.tp}  FP ${m.fp}  FN ${m.fn}  precision ${m.precision.toFixed(3)}  recall ${m.recall.toFixed(3)}`;
    console.log(`\nLikely-duplicate threshold ${LIKELY_DUPLICATE_SCORE}, ${PAIRS.length} pairs (${PAIRS.filter((p) => p.same).length} same, ${PAIRS.filter((p) => !p.same).length} different)\n${row('old', o)}\n${row('new', n)}`);
    for (const t of [0.5, 0.6]) {
      const a = metrics(oldScore, t);
      const b = metrics((p) => newScore(p).score, t);
      console.log(`threshold ${t}: old precision ${a.precision.toFixed(3)} recall ${a.recall.toFixed(3)}; new precision ${b.precision.toFixed(3)} recall ${b.recall.toFixed(3)}`);
    }
    const wrong = PAIRS.filter((p) => (newScore(p).score >= LIKELY_DUPLICATE_SCORE) !== p.same).map((p) => `${p.id}=${newScore(p).score.toFixed(2)}`);
    console.log(`new scorer disagrees with the label on: ${wrong.join(', ') || 'none'}`);
    expect(n.precision).toBeGreaterThanOrEqual(o.precision);
    expect(n.recall).toBeGreaterThanOrEqual(o.recall);
    expect(n.precision > o.precision || n.recall > o.recall).toBe(true);
  });

  it('a name-only match is never strong, whatever else the name does', () => {
    for (const p of PAIRS) {
      const r = newScore(p);
      const onlyName = r.matched.every((m) => m === 'name');
      if (onlyName) expect(r.score).toBeLessThan(STRONG_DUPLICATE_SCORE);
    }
    const r = scoreFactsheetAgainstPerson(
      [{ factType: 'given_name', factValue: 'Ivan' }, { factType: 'surname', factValue: 'Probnov' }],
      person('Ivan', 'Probnov'),
    );
    expect(r.matched).toEqual(['name']);
    expect(r.score).toBeLessThan(0.5);
    expect(r.score).toBeLessThan(STRONG_DUPLICATE_SCORE);
  });

  it('explains a match with field names, and a contradiction with the field that disagrees', () => {
    const same = scoreFactsheetAgainstPerson(
      [{ factType: 'given_name', factValue: 'Pyotr' }, { factType: 'surname', factValue: 'Testov' }, { factType: 'birth_date', factValue: '1850' }, { factType: 'birth_place', factValue: 'Testovka' }],
      person('Pyotr', 'Testov', { birthDate: '1850' }),
    );
    expect(same.matched).toEqual(expect.arrayContaining(['name', 'birth_date']));
    expect(same.missing).toEqual(expect.arrayContaining(['birth_place', 'death_date']));
    expect(same.contradicts).toEqual([]);
    const son = scoreFactsheetAgainstPerson(
      [{ factType: 'given_name', factValue: 'Ivan' }, { factType: 'surname', factValue: 'Testov' }, { factType: 'birth_date', factValue: '1850' }],
      person('Ivan', 'Testov', { birthDate: '1875' }),
    );
    expect(son.contradicts).toContain('birth_date');
    expect(son.score).toBeLessThan(LIKELY_DUPLICATE_SCORE);
    const patronymic = scoreFactsheetAgainstPerson(
      [{ factType: 'given_name', factValue: 'Ivan Petrovich' }, { factType: 'surname', factValue: 'Testov' }],
      person('Ivan Sergeevich', 'Testov'),
    );
    expect(patronymic.contradicts).toContain('patronymic');
  });

  it('keeps the details with values out of the field lists', () => {
    const r = scoreFactsheetAgainstPerson(
      [{ factType: 'given_name', factValue: 'Pyotr' }, { factType: 'surname', factValue: 'Zzsecrettov' }, { factType: 'birth_date', factValue: '1850' }],
      person('Pyotr', 'Zzsecrettov', { birthDate: '1850' }),
    );
    const names = JSON.stringify([r.matched, r.contradicts, r.missing]);
    expect(names).not.toContain('Zzsecrettov');
    expect(names).not.toContain('1850');
  });
});
