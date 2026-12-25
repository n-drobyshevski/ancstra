import { describe, expect, it } from 'vitest';
import { serializeGedcom, type GedcomExportData } from '@/lib/gedcom';

const person = (id: string, isLiving: boolean) =>
  ({ id, givenName: id, surname: 'S', sex: 'U', isLiving }) as GedcomExportData['persons'][number];
const cite = (sourceId: string, on: { personId?: string; eventId?: string; familyId?: string }, detail: string | null = null, text: string | null = null) => ({
  sourceId, citationDetail: detail, citationText: text, personId: null, eventId: null, familyId: null, ...on,
});
const source = (id: string, title: string) => ({
  id, title, author: null, publisher: 'НИАБ', publicationDate: '1858', repositoryName: null, repositoryUrl: null,
});

const data: GedcomExportData = {
  persons: [person('dead', false), person('wife', false), person('alive', true)],
  families: [
    { id: 'f-old', partner1Id: 'dead', partner2Id: 'wife' },
    { id: 'f-living', partner1Id: 'dead', partner2Id: 'alive' },
  ] as GedcomExportData['families'],
  childLinks: [],
  events: [
    { id: 'birth', eventType: 'birth', dateOriginal: '1850', placeText: null, personId: 'dead', familyId: null },
    { id: 'm-old', eventType: 'marriage', dateOriginal: '1875', placeText: null, personId: null, familyId: 'f-old' },
    { id: 'm-living', eventType: 'marriage', dateOriginal: '1999', placeText: null, personId: null, familyId: 'f-living' },
  ],
  sources: {
    sources: [source('s1', 'Ревизская сказка'), source('s2', 'Living record'), source('s3', 'Never cited')],
    citations: [
      cite('s1', { eventId: 'birth' }, 'л. 12', 'строка 1\nстрока 2'),
      cite('s1', { personId: 'dead' }),
      cite('s2', { personId: 'alive' }),
      cite('s2', { eventId: 'm-living' }),
    ],
  },
};

describe.each(['5.5.1', '7.0'] as const)('GEDCOM %s sources and redaction', (version) => {
  it('writes citations and one record per cited source', () => {
    const out = serializeGedcom(data, { version, mode: 'full' });
    expect(out).toContain('1 BIRT\n2 DATE 1850\n2 SOUR @S1@\n3 PAGE л. 12\n3 DATA\n4 TEXT строка 1\n5 CONT строка 2\n');
    expect(out).toContain('0 @S1@ SOUR\n1 TITL Ревизская сказка\n1 PUBL НИАБ, 1858\n');
    expect(out.match(/^0 @S\d+@ SOUR$/gm)).toHaveLength(2);
    expect(out).not.toContain('Never cited');
  });

  it('writes no sources when none are passed', () => {
    const out = serializeGedcom({ ...data, sources: undefined }, { version, mode: 'full' });
    expect(out).not.toMatch(/SOUR @/);
  });

  it('shareable: hides a living couple’s wedding and every source about them', () => {
    const out = serializeGedcom(data, { version, mode: 'shareable' });
    expect(out).toContain('2 DATE 1875');
    expect(out).not.toContain('1999');
    expect(out).not.toContain('Living record');
  });

  it('shareable: also when the living partner was left out of the export', () => {
    const persons = data.persons.filter((p) => !p.isLiving);
    const out = serializeGedcom({ ...data, persons }, { version, mode: 'shareable' });
    expect(out).toContain('2 DATE 1875');
    expect(out).not.toContain('1999');
  });
});
