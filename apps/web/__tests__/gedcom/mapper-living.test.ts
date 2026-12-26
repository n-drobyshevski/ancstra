import { describe, it, expect } from 'vitest';
import { mapGedcomToImport } from '../../lib/gedcom/mapper';
import { parseGedcomString } from '../../lib/gedcom/parse';

function livingByName(ged: string): Record<string, boolean> {
  const data = mapGedcomToImport(parseGedcomString(ged));
  const out: Record<string, boolean> = {};
  for (const p of data.persons) {
    const name = data.names.find((n) => n.personId === p.id)!;
    out[name.givenName] = p.isLiving;
  }
  return out;
}

const year = new Date().getFullYear();

describe('mapper living detection for undated people', () => {
  it('undated parent of a child born in 1903 is not living', () => {
    const r = livingByName([
      '0 @I1@ INDI', '1 NAME Parent /X/',
      '0 @I2@ INDI', '1 NAME Child /X/', '1 BIRT', '2 DATE 1903',
      '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@',
    ].join('\n'));
    expect(r.Parent).toBe(false);
  });

  it('undated grandparent is not living (transitive upwards)', () => {
    const r = livingByName([
      '0 @I1@ INDI', '1 NAME Grandma /X/',
      '0 @I2@ INDI', '1 NAME Mother /X/',
      '0 @I3@ INDI', '1 NAME Kid /X/', '1 BIRT', '2 DATE 1903',
      '0 @F1@ FAM', '1 WIFE @I1@', '1 CHIL @I2@',
      '0 @F2@ FAM', '1 WIFE @I2@', '1 CHIL @I3@',
    ].join('\n'));
    expect(r.Mother).toBe(false);
    expect(r.Grandma).toBe(false);
  });

  it('undated parent of a child who died long ago is not living', () => {
    const r = livingByName([
      '0 @I1@ INDI', '1 NAME Parent /X/',
      '0 @I2@ INDI', '1 NAME Child /X/', '1 DEAT', '2 DATE 1890',
      '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@',
    ].join('\n'));
    expect(r.Parent).toBe(false);
  });

  // Parents outlive children, so a death alone says nothing about them.
  it('undated parent of a child who died on an unknown date may be living', () => {
    const r = livingByName([
      '0 @I1@ INDI', '1 NAME Parent /X/',
      '0 @I2@ INDI', '1 NAME Child /X/', '1 DEAT',
      '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@',
    ].join('\n'));
    expect(r).toEqual({ Parent: true, Child: false });
  });

  it('undated husband, children and brother of someone born in 1790 are not living', () => {
    const r = livingByName([
      '0 @I1@ INDI', '1 NAME Wife /X/', '1 SEX F', '1 BIRT', '2 DATE 1790',
      '0 @I2@ INDI', '1 NAME Husband /X/', '1 SEX M',
      '0 @I3@ INDI', '1 NAME Child /X/',
      '0 @I4@ INDI', '1 NAME Father /X/', '1 SEX M',
      '0 @I5@ INDI', '1 NAME Brother /X/', '1 SEX M',
      '0 @F1@ FAM', '1 HUSB @I2@', '1 WIFE @I1@', '1 CHIL @I3@',
      '0 @F2@ FAM', '1 HUSB @I4@', '1 CHIL @I1@', '1 CHIL @I5@',
    ].join('\n'));
    expect(r).toEqual({ Wife: false, Husband: false, Child: false, Father: false, Brother: false });
  });

  it('undated person with no relatives stays living', () => {
    expect(livingByName('0 @I1@ INDI\n1 NAME Lonely /X/')).toEqual({ Lonely: true });
  });

  it('undated parent of a child born 20 years ago stays living', () => {
    const r = livingByName([
      '0 @I1@ INDI', '1 NAME Parent /X/',
      '0 @I2@ INDI', '1 NAME Child /X/', '1 BIRT', `2 DATE ${year - 20}`,
      '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@',
    ].join('\n'));
    expect(r.Parent).toBe(true);
    expect(r.Child).toBe(true);
  });

  it('does not change people who have their own dates', () => {
    const r = livingByName([
      '0 @I1@ INDI', '1 NAME Young /X/', '1 BIRT', `2 DATE ${year - 40}`,
      '0 @I2@ INDI', '1 NAME Child /X/', '1 BIRT', '2 DATE 1903',
      '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@',
    ].join('\n'));
    expect(r.Young).toBe(true);
  });
});
