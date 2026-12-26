import { describe, expect, it } from 'vitest';
import { workOutLiving, type LivingTree } from './living';

const NOW = 2026;

/**
 * A family tree in one line per person or family:
 *   'Ann F b1850 d1901 census1897' · 'Ann+Bob: Cid Dan' · '+: Eve Fay' (parents not in the tree)
 * `b<1850` is a birth before 1850, `b>1850` after it, `b1850-1860` between.
 * `alive` and `gone` are what a person said; `+died` is a death without a date.
 */
function status(lines: string[], limitYears?: number): Record<string, string> {
  const persons: LivingTree['persons'][number][] = [];
  const families: LivingTree['families'][number][] = [];
  const childLinks: LivingTree['childLinks'][number][] = [];
  const events: LivingTree['events'][number][] = [];
  const dated = (text: string) => {
    const [, sign, from, to] = text.match(/^([<>]?)(\d+)(?:-(\d+))?$/)!;
    return {
      dateSort: Number(from) * 10000,
      dateEndSort: to ? Number(to) * 10000 : null,
      dateModifier: sign === '<' ? 'before' : sign === '>' ? 'after' : to ? 'between' : 'exact',
    };
  };
  for (const line of lines) {
    const family = line.match(/^(\w*)\+(\w*)(?: m(\S+))?:(.*)$/);
    if (family) {
      const id = `f${families.length}`;
      families.push({ id, partner1Id: family[1] || null, partner2Id: family[2] || null });
      if (family[3]) events.push({ personId: null, familyId: id, eventType: 'marriage', ...dated(family[3]) });
      for (const word of family[4].trim().split(/\s+/).filter(Boolean)) {
        const [child, how] = word.split('/');
        childLinks.push({ familyId: id, personId: child, relationshipToParent1: how ?? 'biological', relationshipToParent2: how ?? 'biological' });
      }
      continue;
    }
    const [id, ...words] = line.split(' ');
    let sex = 'U';
    let stated: boolean | null = null;
    for (const w of words) {
      if (w === 'M' || w === 'F') sex = w;
      else if (w === 'alive') stated = true;
      else if (w === 'gone') stated = false;
      else if (w === '+died') events.push({ personId: id, familyId: null, eventType: 'death', dateSort: null });
      else {
        const [, type, when] = w.match(/^([a-z]+)([<>\d].*)$/)!;
        const eventType = type === 'b' ? 'birth' : type === 'd' ? 'death' : type;
        events.push({ personId: id, familyId: null, eventType, ...dated(when) });
      }
    }
    persons.push({ id, sex, stated });
  }
  const result = workOutLiving({ persons, families, childLinks, events }, { currentYear: NOW, limitYears });
  return Object.fromEntries([...result].map(([id, s]) => [
    id,
    s.source === 'none' ? (s.isLiving ? 'unknown' : 'broken') : `${s.isLiving ? 'living' : 'deceased'} (${s.source})`,
  ]));
}

describe('a person’s own dates', () => {
  it('compares the birth with the limit', () => {
    expect(status(['Old b1926', 'Young b1927'])).toEqual({ Old: 'deceased (dates)', Young: 'living (dates)' });
    expect(status(['Old b1926', 'Young b1927'], 120)).toEqual({ Old: 'living (dates)', Young: 'living (dates)' });
  });

  it('treats a recorded death as a death, with or without a date', () => {
    expect(status(['A b1980 d2001', 'B b1980 +died', 'C burial1999', 'D +died']))
      .toEqual({ A: 'deceased (dates)', B: 'deceased (dates)', C: 'deceased (dates)', D: 'deceased (dates)' });
  });

  it('uses other dated events when there is no birth date', () => {
    expect(status(['A census1897', 'B residence1980', 'C immigration>1890'])).toEqual({
      A: 'deceased (dates)', B: 'unknown', C: 'unknown',
    });
  });

  it('reads “before”, “after” and “between” as ranges', () => {
    expect(status(['A b<1900', 'B b<1960', 'C b>1850', 'D b>1950', 'E b1890-1900', 'F b1900-1960'])).toEqual({
      A: 'deceased (dates)', B: 'unknown', C: 'unknown', D: 'living (dates)', E: 'deceased (dates)', F: 'unknown',
    });
  });

  it('says unknown when there is nothing to go on', () => {
    expect(status(['A'])).toEqual({ A: 'unknown' });
  });

  it('believes the family over the dates, but not over a dated death', () => {
    expect(status(['A b1920 alive', 'B alive', 'C gone', 'D b1990 gone', 'E d2001 alive', 'F +died alive'])).toEqual({
      A: 'living (stated)', B: 'living (stated)', C: 'deceased (stated)', D: 'deceased (stated)',
      E: 'deceased (dates)', F: 'living (stated)',
    });
  });
});

describe('people without dates among dated relatives', () => {
  it('clears everyone around an 18th-century couple', () => {
    const all = status([
      'Ivan M b1750', 'Wife F', 'Father M', 'Mother F', 'Grandpa M',
      'Brother M', 'BrothersWife F', 'Nephew M', 'Son M', 'SonsWife F', 'Grandson M', 'GreatGranddaughter F',
      'Father+Mother: Ivan Brother', 'Grandpa+: Father', 'Ivan+Wife: Son', 'Brother+BrothersWife: Nephew',
      'Son+SonsWife: Grandson', 'Grandson+: GreatGranddaughter',
    ]);
    expect(all.Ivan).toBe('deceased (dates)');
    const { Ivan: _own, ...others } = all;
    expect(new Set(Object.values(others))).toEqual(new Set(['deceased (relatives)']));
  });

  it('clears the ancestors of someone born in 1903', () => {
    expect(status(['Kid b1903', 'Mother F', 'Grandma F', 'Mother+: Kid', 'Grandma+: Mother'])).toMatchObject({
      Mother: 'deceased (relatives)', Grandma: 'deceased (relatives)',
    });
  });

  it('counts generations when the only date is a recent one', () => {
    const chain = status([
      'Me b1995', 'P', 'GP', 'GGP', 'GGGP', 'G4', 'P+: Me', 'GP+: P', 'GGP+: GP', 'GGGP+: GGP', 'G4+: GGGP',
    ]);
    expect(chain).toMatchObject({ P: 'living (relatives)', GP: 'unknown', GGGP: 'unknown', G4: 'deceased (relatives)' });
  });

  it('does not touch relatives who may well be alive', () => {
    const r = status([
      'Me b1980', 'Wife F', 'Kid', 'Mum F', 'Dad M', 'Sister F', 'Niece F', 'Nan F b1932', 'Grandad M',
      'Me+Wife: Kid', 'Dad+Mum: Me Sister', 'Sister+: Niece', 'Grandad+Nan: Mum',
    ]);
    expect(Object.entries(r).filter(([, s]) => s.startsWith('deceased'))).toEqual([]);
    expect(r).toMatchObject({ Kid: 'living (relatives)', Mum: 'living (relatives)', Niece: 'living (relatives)', Grandad: 'unknown' });
  });

  it('leaves room for old fathers and much younger wives', () => {
    // A child of a man born in 1870 can have been born in 1945, his second wife in 1925 or later.
    expect(status(['Dad M b1870', 'Child', 'Dad+: Child'])).toMatchObject({ Child: 'unknown' });
    expect(status(['Man M b1890', 'Wife F', 'Man+Wife:'])).toMatchObject({ Wife: 'unknown' });
    // Not so for a mother born in 1870.
    expect(status(['Mum F b1870', 'Child', 'Mum+: Child'])).toMatchObject({ Child: 'deceased (relatives)' });
  });

  it('uses the death of a parent or a partner, and the wedding', () => {
    expect(status(['Dad M d1890', 'Child', 'Dad+: Child'])).toMatchObject({ Child: 'deceased (relatives)' });
    expect(status(['Man M d1890', 'Wife F', 'Man+Wife:'])).toMatchObject({ Wife: 'deceased (relatives)' });
    expect(status(['A M', 'B F', 'A+B m1880:'])).toEqual({ A: 'deceased (dates)', B: 'deceased (dates)' });
  });

  it('links children whose parents are not in the tree', () => {
    expect(status(['A b1800', 'B', 'C b2000', 'D', '+: A B', '+: C D'])).toMatchObject({ B: 'deceased (relatives)', D: 'living (relatives)' });
    // Each counts from the dated one directly, wherever that one comes in the list.
    const gone = 'deceased (relatives)';
    expect(status(['A', 'B b1878', 'C', '+: A B C'])).toMatchObject({ A: gone, C: gone });
    expect(status(['A b1900', 'B b1878', 'C', '+: A B C'])).toMatchObject({ C: gone });
    expect(status(['A b1990', 'B', 'C b1985', '+: A B C']).B).toBe('living (relatives)');
  });

  it('ignores adoptive, foster and step parents', () => {
    expect(status(['Dad M b1800', 'A', 'B', 'C', 'D', 'Dad+: A/adopted B/foster C/step D/unknown'])).toMatchObject({
      A: 'unknown', B: 'unknown', C: 'unknown', D: 'deceased (relatives)',
    });
  });

  it('learns nothing about the parents from a child who died without a date', () => {
    expect(status(['Baby +died', 'Mum F', 'Mum+: Baby'])).toMatchObject({ Mum: 'unknown' });
  });

  it('does not reach past someone who is said to be alive', () => {
    expect(status(['Dad M b1840', 'Aunt F alive', 'Husband M', 'Dad+: Aunt', 'Husband+Aunt:'])).toMatchObject({
      Aunt: 'living (stated)', Husband: 'unknown',
    });
  });
});

describe('wrong data', () => {
  it('says unknown when the dates contradict each other', () => {
    // A child born in 1990 with a father born in 1800: the undated mother fits neither.
    expect(status(['Dad M b1800', 'Mum F', 'Kid b1990', 'Dad+Mum: Kid']).Mum).toBe('unknown');
    // An unusually old father, and a grandchild who shows it.
    expect(status(['Dad M b1850', 'Daughter F', 'Kid b1975', 'Dad+: Daughter', 'Daughter+: Kid']).Daughter).toBe('unknown');
  });

  it('does not run away when people are their own ancestors', () => {
    const r = status(['A', 'B', 'C', 'Friend', 'A+: B', 'B+: C', 'C+: A', 'C+Friend:']);
    expect(Object.values(r)).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
  });

  it('ignores links to people who are not in the tree', () => {
    expect(status(['A', 'Gone+A: Nobody'])).toEqual({ A: 'unknown' });
  });
});

describe('large trees', () => {
  it('works out 20,000 people quickly and without giving up early', () => {
    const persons: LivingTree['persons'][number][] = [];
    const families: LivingTree['families'][number][] = [];
    const childLinks: LivingTree['childLinks'][number][] = [];
    const events: LivingTree['events'][number][] = [];
    // 20 lines of descent from 1600, no dates below the founders; every couple has two children.
    const add = (sex: string) => { const id = `p${persons.length}`; persons.push({ id, sex, stated: null }); return id; };
    let line = 0;
    while (persons.length < 20_000) {
      const founder = add('M');
      events.push({ personId: founder, familyId: null, eventType: 'birth', dateSort: (1600 + (line++ % 50)) * 10000 });
      let row = [founder];
      for (let depth = 0; depth < 8; depth++) {
        const next: string[] = [];
        for (const parent of row) {
          const id = `f${families.length}`;
          families.push({ id, partner1Id: parent, partner2Id: add('F') });
          for (const sex of ['M', 'F']) { const child = add(sex); childLinks.push({ familyId: id, personId: child }); next.push(child); }
        }
        row = next;
      }
    }
    const started = performance.now();
    const result = workOutLiving({ persons, families, childLinks, events }, { currentYear: NOW });
    expect(performance.now() - started).toBeLessThan(2000);
    // 1649 + 6 generations is before 1926 even for old fathers.
    const second = [...result.values()].filter((s) => !s.isLiving).length;
    expect(second).toBeGreaterThan(persons.length / 4);
  });
});
