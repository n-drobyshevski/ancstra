import { describe, it, expect } from 'vitest';
import { analyzeFacts, compareFactValues, MULTI_VALUED_TYPES, type RuleFact } from '../facts/conflict-rules';

let n = 0;
const fact = (factType: string, factValue: string, researchItemId: string | null = null, accepted?: boolean | null): RuleFact =>
  ({ id: `f${String(++n).padStart(3, '0')}`, factType, factValue, researchItemId, accepted });

describe('compareFactValues', () => {
  it('ignores whitespace and case', () => {
    expect(compareFactValues('name', 'Jan  Testov', ' jan testov ')).toBe('same');
    expect(compareFactValues('birth_date', '12 MAR 1903', '12 Mar 1903')).toBe('same');
  });

  it('keeps different names and values apart', () => {
    expect(compareFactValues('name', 'Jan Testov', 'Jan Testowski')).toBe('conflict');
    expect(compareFactValues('religion', 'Orthodox', 'Catholic')).toBe('conflict');
  });

  describe('places', () => {
    it.each([
      ['д. Тестовка', 'Тестовка'],
      ['дер. Тестовка', 'тестовка'],
      ['д.Тестовка', 'с. Тестовка'],
      ['село Тестовка', 'Тестовка'],
      ['г. Пробное', 'Пробное'],
      ['гор. Пробное', 'Пробное'],
      ['wieś Testowo', 'Testowo'],
      ['wies Testowo', 'Testowo'],
      ['m. Testowo', 'Testowo'],
      ['v. Testville', 'd. Testville'],
      ['д. Тестовка, Минская губ.', 'Тестовка, Минская губ.'],
    ])('%s is the same place as %s', (a, b) => {
      expect(compareFactValues('birth_place', a, b)).toBe('same');
    });

    it('treats different place names as different places', () => {
      expect(compareFactValues('birth_place', 'д. Тестовка', 'д. Пробное')).toBe('conflict');
      expect(compareFactValues('death_place', 'Testville', 'Testville Nova')).toBe('conflict');
      expect(compareFactValues('marriage_place', 'Testville, Mogilev gub.', 'Testville, Minsk gub.')).toBe('conflict');
    });

    it('applies the same rule to residence', () => {
      expect(compareFactValues('residence', 'д. Тестовка', 'Тестовка')).toBe('same');
    });

    it('does not strip prefixes from other fact types', () => {
      expect(compareFactValues('name', 'д. Иван', 'Иван')).toBe('conflict');
    });
  });

  describe('dates', () => {
    it.each(['abt 1903', 'около 1903', 'ок. 1903', 'c. 1903', '12 MAR 1903', 'Mar 1903', 'ABT 12 Mar 1903'])(
      '1903 and %s are compatible',
      (other) => {
        expect(compareFactValues('birth_date', '1903', other)).toBe('compatible');
        expect(compareFactValues('birth_date', other, '1903')).toBe('compatible');
      },
    );

    it('1903 and 1911 conflict', () => {
      expect(compareFactValues('birth_date', '1903', '1911')).toBe('conflict');
      expect(compareFactValues('death_date', 'abt 1903', '1911')).toBe('conflict');
    });

    it('abt 1903 and 1905 are compatible, 1906 is not', () => {
      expect(compareFactValues('birth_date', 'abt 1903', '1905')).toBe('compatible');
      expect(compareFactValues('birth_date', 'abt 1903', '1901')).toBe('compatible');
      expect(compareFactValues('birth_date', 'abt 1903', '1906')).toBe('conflict');
      expect(compareFactValues('birth_date', 'abt 1903', '1900')).toBe('conflict');
    });

    it('two different full dates conflict, even in one year', () => {
      expect(compareFactValues('birth_date', '12 Mar 1903', '13 Mar 1903')).toBe('conflict');
      expect(compareFactValues('birth_date', '12 Mar 1903', '12 Apr 1903')).toBe('conflict');
    });

    it('a month and a full date in it are compatible; another month is not', () => {
      expect(compareFactValues('birth_date', 'Mar 1903', '12 Mar 1903')).toBe('compatible');
      expect(compareFactValues('birth_date', 'Mar 1903', '12 Apr 1903')).toBe('conflict');
    });

    it('reads before, after and between', () => {
      expect(compareFactValues('birth_date', 'bef 1900', '1899')).toBe('compatible');
      expect(compareFactValues('birth_date', 'bef 1900', '1905')).toBe('conflict');
      expect(compareFactValues('birth_date', 'aft 1900', '1905')).toBe('compatible');
      expect(compareFactValues('birth_date', 'aft 1900', '1890')).toBe('conflict');
      expect(compareFactValues('birth_date', 'bet 1900 and 1905', '1903')).toBe('compatible');
      expect(compareFactValues('birth_date', 'bet 1900 and 1905', '1910')).toBe('conflict');
    });

    it('a date it cannot read is only the same as itself', () => {
      expect(compareFactValues('birth_date', 'late 1800s', 'late 1800s')).toBe('same');
      expect(compareFactValues('birth_date', 'late 1800s', '1850')).toBe('conflict');
    });
  });
});

describe('analyzeFacts', () => {
  it('reports compatible pairs and no conflict for 1903 / abt 1903 / 12 MAR 1903', () => {
    const a = fact('birth_date', '1903');
    const b = fact('birth_date', 'abt 1903');
    const c = fact('birth_date', '12 MAR 1903');
    const { conflicts, compatible } = analyzeFacts([a, b, c]);
    expect(conflicts).toEqual([]);
    expect(compatible.map((p) => p.facts.map((f) => f.id))).toEqual([[a.id, b.id], [a.id, c.id], [b.id, c.id]]);
  });

  it('reports a conflict with its facts and conflicting pairs', () => {
    const a = fact('birth_date', '1903');
    const b = fact('birth_date', '1911');
    const c = fact('birth_date', 'abt 1903');
    const [finding] = analyzeFacts([a, b, c]).conflicts;
    expect(finding.factType).toBe('birth_date');
    expect(finding.facts.map((f) => f.id)).toEqual([a.id, b.id, c.id]);
    expect(finding.conflictingPairs.map((p) => p.map((f) => f.id))).toEqual([[a.id, b.id], [b.id, c.id]]);
  });

  it('never compares multi-valued types', () => {
    const facts = MULTI_VALUED_TYPES.flatMap((t) => [fact(t, 'one'), fact(t, 'two')]);
    expect(analyzeFacts(facts)).toEqual({ conflicts: [], compatible: [] });
  });

  describe('parents', () => {
    it('allows two different parents', () => {
      expect(analyzeFacts([fact('parent_name', 'Pavel Testov'), fact('parent_name', 'Anna Testova')]).conflicts).toEqual([]);
    });
    it('counts the same parent written twice once', () => {
      const facts = [fact('parent_name', 'Pavel Testov'), fact('parent_name', 'pavel  testov'), fact('parent_name', 'Anna Testova')];
      expect(analyzeFacts(facts).conflicts).toEqual([]);
    });
    it('conflicts at three different parents', () => {
      const facts = [fact('parent_name', 'Pavel Testov'), fact('parent_name', 'Anna Testova'), fact('parent_name', 'Nikolai Testov')];
      const { conflicts } = analyzeFacts(facts);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0].factType).toBe('parent_name');
      expect(conflicts[0].conflictingPairs).toHaveLength(3);
    });
    it('does not count a rejected parent', () => {
      const facts = [fact('parent_name', 'Pavel Testov'), fact('parent_name', 'Anna Testova'), fact('parent_name', 'Nikolai Testov', null, false)];
      expect(analyzeFacts(facts).conflicts).toEqual([]);
    });
  });

  describe('marriages', () => {
    it('keeps different spouses from different documents apart', () => {
      const facts = [
        fact('spouse_name', 'Anna Sampleova', 'doc-1'), fact('marriage_date', '1872', 'doc-1'),
        fact('spouse_name', 'Maria Exampleova', 'doc-2'), fact('marriage_date', '1881', 'doc-2'),
      ];
      expect(analyzeFacts(facts).conflicts).toEqual([]);
    });

    it('conflicts on a different date inside one document', () => {
      const facts = [
        fact('spouse_name', 'Anna Sampleova', 'doc-1'), fact('marriage_date', '1872', 'doc-1'), fact('marriage_date', '1875', 'doc-1'),
      ];
      expect(analyzeFacts(facts).conflicts.map((c) => c.factType)).toEqual(['marriage_date']);
    });

    it('treats documents that name the same spouse as one marriage', () => {
      const facts = [
        fact('spouse_name', 'Anna Sampleova', 'doc-1'), fact('marriage_date', '1872', 'doc-1'),
        fact('spouse_name', 'anna  sampleova', 'doc-2'), fact('marriage_date', '1875', 'doc-2'),
      ];
      expect(analyzeFacts(facts).conflicts.map((c) => c.factType)).toEqual(['marriage_date']);
    });

    it('accepts a compatible date and place for one marriage', () => {
      const facts = [
        fact('spouse_name', 'Anna Sampleova', 'doc-1'), fact('marriage_date', '1872', 'doc-1'), fact('marriage_place', 'д. Тестовка', 'doc-1'),
        fact('spouse_name', 'Anna Sampleova', 'doc-2'), fact('marriage_date', 'abt 1872', 'doc-2'), fact('marriage_place', 'Тестовка', 'doc-2'),
      ];
      const { conflicts, compatible } = analyzeFacts(facts);
      expect(conflicts).toEqual([]);
      expect(compatible.map((p) => p.factType)).toEqual(['marriage_date']);
    });

    it('does not compare dates of a document that names two spouses', () => {
      const facts = [
        fact('spouse_name', 'Anna Sampleova', 'doc-1'), fact('spouse_name', 'Maria Exampleova', 'doc-1'),
        fact('marriage_date', '1872', 'doc-1'), fact('marriage_date', '1881', 'doc-1'),
      ];
      expect(analyzeFacts(facts).conflicts).toEqual([]);
    });

    it('does not compare dates of two documents that name nobody', () => {
      const facts = [fact('marriage_date', '1872', 'doc-1'), fact('marriage_date', '1881', 'doc-2')];
      expect(analyzeFacts(facts).conflicts).toEqual([]);
    });
  });
});

describe('name and sex facts', () => {
  it('treats given_name, surname and sex as single-valued', () => {
    for (const t of ['given_name', 'surname', 'sex']) expect(MULTI_VALUED_TYPES).not.toContain(t);
  });

  it('compares names ignoring case and whitespace', () => {
    expect(compareFactValues('given_name', 'Pyotr  Sergeevich', ' pyotr sergeevich ')).toBe('same');
    expect(compareFactValues('surname', 'Testov', 'TESTOV')).toBe('same');
    expect(compareFactValues('surname', 'Testov', 'Testova')).toBe('conflict');
  });

  it('two different sexes conflict; the same sex in another case does not', () => {
    const { conflicts } = analyzeFacts([fact('sex', 'M'), fact('sex', 'F')]);
    expect(conflicts.map((c) => c.factType)).toEqual(['sex']);
    expect(analyzeFacts([fact('sex', 'M'), fact('sex', 'm')]).conflicts).toEqual([]);
  });

  it('two different given names conflict', () => {
    const { conflicts } = analyzeFacts([fact('given_name', 'Pyotr Sergeevich'), fact('given_name', 'Ivan Petrovich')]);
    expect(conflicts.map((c) => c.factType)).toEqual(['given_name']);
  });
});
