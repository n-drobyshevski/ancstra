/**
 * Invented GEDCOM files for tests and for measuring import time. Every name,
 * place and date is made up; two generations of couples with two children.
 */
const GIVEN_M = ['Aldric', 'Bovan', 'Cestmir', 'Dorvin', 'Edmar', 'Falko', 'Gorim', 'Havel'];
const GIVEN_F = ['Alvina', 'Berta', 'Corva', 'Delia', 'Elmira', 'Fenna', 'Garda', 'Halla'];
const SURNAMES = ['Zorvak', 'Pellin', 'Quarnby', 'Ristow', 'Sablek', 'Tormund', 'Ulvane', 'Vexley', 'Wolmar', 'Yarrick'];
const PLACES = ['Testville', 'Examplow', 'Mockburg', 'Sampleton', 'Fakedorf'];

export interface GedcomOptions {
  /** Approximate number of people (rounded down to a multiple of 8). */
  people: number;
  /** Extra SOUR records (and one citation each on the first people). */
  sources?: number;
  /** Persons at the end of the file with a recent birth and no death: presumed living. */
  living?: number;
  /** Surname for the first family, to find it again in a test. */
  firstSurname?: string;
}

export function buildGedcom(opts: GedcomOptions): string {
  const families = Math.floor(opts.people / 8) * 2;
  const total = families * 4;
  const living = opts.living ?? 0;
  const lines: string[] = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
  const indi = (i: number) => `@I${i + 1}@`;

  const person = (i: number, sex: 'M' | 'F', surname: string, birthYear: number, isLiving: boolean) => {
    const given = (sex === 'M' ? GIVEN_M : GIVEN_F)[i % 8];
    lines.push(`0 ${indi(i)} INDI`, `1 NAME ${given} /${surname}/`, `1 SEX ${sex}`);
    lines.push('1 BIRT', `2 DATE ${1 + (i % 28)} JAN ${birthYear}`, `2 PLAC ${PLACES[i % PLACES.length]}`);
    if (!isLiving) lines.push('1 DEAT', `2 DATE ${birthYear + 60 + (i % 20)}`);
    if (opts.sources && i < opts.sources) lines.push(`1 SOUR @S${i + 1}@`, '2 PAGE 12');
  };

  // Persons 0..2F-1 are the parents (husband 2f, wife 2f+1); 2F..4F-1 their children.
  const surnameOf = (f: number) => (f === 0 && opts.firstSurname ? opts.firstSurname : SURNAMES[f % SURNAMES.length]);
  const isLivingIdx = (i: number) => i >= total - living;
  for (let f = 0; f < families; f++) {
    person(2 * f, 'M', surnameOf(f), 1800 + (f % 60), false);
    person(2 * f + 1, 'F', SURNAMES[(f + 3) % SURNAMES.length], 1802 + (f % 60), false);
  }
  for (let f = 0; f < families; f++) {
    const a = 2 * families + 2 * f;
    person(a, 'M', surnameOf(f), isLivingIdx(a) ? 1995 : 1830 + (f % 60), isLivingIdx(a));
    person(a + 1, 'F', surnameOf(f), isLivingIdx(a + 1) ? 1996 : 1833 + (f % 60), isLivingIdx(a + 1));
  }
  for (let f = 0; f < families; f++) {
    lines.push(`0 @F${f + 1}@ FAM`, `1 HUSB ${indi(2 * f)}`, `1 WIFE ${indi(2 * f + 1)}`);
    lines.push(`1 CHIL ${indi(2 * families + 2 * f)}`, `1 CHIL ${indi(2 * families + 2 * f + 1)}`);
    lines.push('1 MARR', `2 DATE ${1825 + (f % 60)}`, `2 PLAC ${PLACES[f % PLACES.length]}`);
  }
  for (let s = 0; s < (opts.sources ?? 0); s++) lines.push(`0 @S${s + 1}@ SOUR`, `1 TITL Invented register ${s + 1}`);
  lines.push('0 TRLR', '');
  return lines.join('\n');
}
