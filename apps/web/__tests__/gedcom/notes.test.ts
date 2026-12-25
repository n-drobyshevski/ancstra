import { describe, it, expect } from 'vitest';
import type { PersonListItem } from '@ancstra/shared';
import { serializeToGedcom } from '../../lib/gedcom/serialize';
import { serializeGedcom70 } from '../../lib/gedcom/serialize-70';
import { parseGedcomString } from '../../lib/gedcom/parse';
import { mapGedcomToImport } from '../../lib/gedcom/mapper';

function person(id: string, overrides: Partial<PersonListItem> = {}): PersonListItem {
  return {
    id,
    givenName: 'Афанасий',
    surname: 'Дробышевский',
    sex: 'M',
    isLiving: false,
    birthDate: null,
    deathDate: null,
    ...overrides,
  };
}

const WORDS = ['Деревня', 'Костюковка', 'под', 'Гомелем', 'архив', 'ЗАГС', 'запись', 'о', 'рождении', 'Афанасия'];

/** 9 lines, about 2,400 characters, Cyrillic, with edge cases kept inside it. */
function makeNote(): string {
  const lines: string[] = [];
  for (let i = 0; i < 9; i++) {
    let line = '';
    for (let j = 0; line.length < 265; j++) line += (line ? ' ' : '') + WORDS[(i + j) % WORDS.length];
    lines.push(line);
  }
  lines[2] = '  ' + lines[2] + ' ';              // leading and trailing spaces
  lines[4] = '';                                  // empty line
  lines[6] = 'Ж'.repeat(450);                     // no space to break on
  lines[7] = lines[7].slice(0, 199) + ' ' + lines[7].slice(199); // space right at the 200 boundary
  return lines.join('\n');
}

const NOTE = makeNote();

function exportOne(note: string | null, opts: { isLiving?: boolean; redact?: boolean } = {}) {
  const p = person('p1', { isLiving: opts.isLiving ?? false });
  const data = {
    persons: [p],
    families: [],
    childLinks: [],
    events: [],
    notesByPersonId: new Map([['p1', note]]),
    ...(opts.redact ? { presumedLivingIds: new Set(['p1']) } : {}),
  };
  return data;
}

describe('GEDCOM notes export', () => {
  it('the fixture is a 9-line Cyrillic note of about 2,400 characters', () => {
    expect(NOTE.split('\n')).toHaveLength(9);
    expect(NOTE.length).toBeGreaterThan(2300);
    expect(NOTE.length).toBeLessThan(2700);
  });

  it('5.5.1 writes NOTE, CONT per line and no value line over 200 characters', () => {
    const out = serializeToGedcom(exportOne(NOTE), 'full');
    const lines = out.split('\n');
    expect(lines.filter((l) => l.startsWith('1 NOTE'))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('2 CONT')).length).toBe(8); // 8 extra logical lines
    expect(lines.some((l) => l.startsWith('2 CONC'))).toBe(true);
    for (const l of lines) {
      if (/^2 (CONC|CONT)/.test(l) || l.startsWith('1 NOTE')) {
        expect(l.replace(/^\S+ \S+ ?/, '').length).toBeLessThanOrEqual(200);
      }
    }
  });

  it('round trip import, export, import returns the identical note (5.5.1)', () => {
    const out = serializeToGedcom(exportOne(NOTE), 'full');
    const imported = mapGedcomToImport(parseGedcomString(out));
    expect(imported.persons[0].notes).toBe(NOTE);

    // second generation: export what was imported, import again
    const again = serializeToGedcom(
      exportOne(imported.persons[0].notes),
      'full',
    );
    expect(mapGedcomToImport(parseGedcomString(again)).persons[0].notes).toBe(NOTE);
  });

  it('7.0 uses NOTE and CONT only, and round trips', () => {
    const out = serializeGedcom70(exportOne(NOTE), 'full');
    expect(out).not.toMatch(/^2 CONC/m);
    expect(out.split('\n').filter((l) => l.startsWith('2 CONT'))).toHaveLength(8);
    const imported = mapGedcomToImport(parseGedcomString(out));
    expect(imported.persons[0].notes).toBe(NOTE);
  });

  it('writes no NOTE for a person without a note', () => {
    expect(serializeToGedcom(exportOne(null), 'full')).not.toContain('NOTE');
    expect(serializeGedcom70(exportOne(''), 'full')).not.toContain('NOTE');
  });

  it('does not split a surrogate pair at the line limit', () => {
    const note = '😀'.repeat(150);
    const out = serializeToGedcom(exportOne(note), 'full');
    expect(mapGedcomToImport(parseGedcomString(out)).persons[0].notes).toBe(note);
    expect(out).not.toMatch(/[\ud800-\udbff]\n/);
  });
});

describe('GEDCOM notes redaction', () => {
  it.each([
    ['5.5.1 via isLiving flag', (d: ReturnType<typeof exportOne>) => serializeToGedcom(d, 'shareable'), { isLiving: true }],
    ['5.5.1 via presumedLivingIds', (d: ReturnType<typeof exportOne>) => serializeToGedcom(d, 'shareable'), { redact: true }],
    ['7.0 via isLiving flag', (d: ReturnType<typeof exportOne>) => serializeGedcom70(d, 'shareable'), { isLiving: true }],
    ['7.0 via presumedLivingIds', (d: ReturnType<typeof exportOne>) => serializeGedcom70(d, 'shareable'), { redact: true }],
  ])('redacted person exports no note (%s)', (_label, serialize, opts) => {
    const out = serialize(exportOne(NOTE, opts));
    expect(out).toContain('1 NAME Living //');
    expect(out).not.toMatch(/NOTE|CONT|CONC/);
    expect(out).not.toContain('Костюковка');
  });

  it('a non-redacted person keeps the note in shareable mode', () => {
    const out = serializeToGedcom(exportOne('Короткая заметка'), 'shareable');
    expect(out).toContain('1 NOTE Короткая заметка');
  });
});
