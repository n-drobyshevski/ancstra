import type { PersonListItem, FamilyRecord, ChildLink } from '@ancstra/shared';

/** Event shape expected by the serializer */
export interface GedcomExportEvent {
  id: string;
  eventType: string;
  dateOriginal: string | null;
  placeText: string | null;
  personId: string | null;
  familyId: string | null;
  [key: string]: unknown;
}

/** Full input data for GEDCOM export */
export interface GedcomExportData {
  persons: PersonListItem[];
  families: FamilyRecord[];
  childLinks: ChildLink[];
  events: GedcomExportEvent[];
  /**
   * Optional override for the redact-set used in `shareable` mode. When the
   * caller supplies it (typically computed by the tRPC router using the
   * family's `livingThresholdYears`), shareable exports redact persons in
   * this set. When undefined, falls back to the literal `person.isLiving`
   * flag — preserves behaviour for any direct caller that hasn't migrated.
   */
  presumedLivingIds?: ReadonlySet<string>;
  /**
   * Optional person notes keyed by person id (`persons.notes`). `getTreeData`
   * does not return notes, so callers load them separately. Notes of persons
   * redacted in shareable mode are never written.
   */
  notesByPersonId?: ReadonlyMap<string, string | null>;
}

/** Max characters of value text on one physical GEDCOM line before CONC. */
const MAX_NOTE_LINE = 200;

/**
 * Split text into chunks of at most `max` UTF-16 units without cutting a
 * surrogate pair. Prefers to break right after a space (the space stays on the
 * left chunk, so a CONC chunk never starts with whitespace and joining the
 * chunks with '' restores the text exactly). Falls back to a hard split.
 */
function splitForConc(text: string, max: number): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max - 1) + 1; // break after the space
    if (cut <= 0) cut = max;
    const code = rest.charCodeAt(cut - 1);
    if (cut === max && code >= 0xd800 && code <= 0xdbff) cut -= 1; // keep surrogate pair together
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  chunks.push(rest);
  return chunks;
}

/**
 * GEDCOM lines for a multi-line note: `1 NOTE` + `2 CONT` per extra line.
 * With `conc` (5.5.1) physical lines over 200 chars continue with `2 CONC`;
 * GEDCOM 7.0 has no CONC, so lines are written as they are.
 */
export function noteToGedcomLines(note: string, conc: boolean): string[] {
  const out: string[] = [];
  note.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
    const chunks = conc ? splitForConc(line, MAX_NOTE_LINE) : [line];
    chunks.forEach((chunk, j) => {
      const tag = i === 0 && j === 0 ? '1 NOTE' : j === 0 ? '2 CONT' : '2 CONC';
      out.push(chunk === '' ? tag : `${tag} ${chunk}`);
    });
  });
  return out;
}

export type ExportMode = 'full' | 'shareable';

/** Map internal event type strings to GEDCOM tags */
const EVENT_TYPE_TO_TAG: Record<string, string> = {
  birth: 'BIRT',
  death: 'DEAT',
  marriage: 'MARR',
  burial: 'BURI',
  christening: 'CHR',
  baptism: 'BAPM',
  immigration: 'IMMI',
  emigration: 'EMIG',
  naturalization: 'NATU',
  census: 'CENS',
  probate: 'PROB',
  will: 'WILL',
  graduation: 'GRAD',
  retirement: 'RETI',
  divorce: 'DIV',
  annulment: 'ANUL',
  engagement: 'ENGA',
  residence: 'RESI',
  occupation: 'OCCU',
};

function getGedcomTag(eventType: string): string {
  return EVENT_TYPE_TO_TAG[eventType.toLowerCase()] ?? 'EVEN';
}

/**
 * Serialize tree data to GEDCOM 5.5.1 format.
 *
 * @param data - persons, families, childLinks, events
 * @param mode - 'full' or 'shareable' (living persons redacted)
 * @returns GEDCOM string with UTF-8 BOM prefix
 */
export function serializeToGedcom(data: GedcomExportData, mode: ExportMode): string {
  const { persons, families, childLinks, events, presumedLivingIds, notesByPersonId } = data;
  const lines: string[] = [];

  // Build UUID → XREF maps
  const personXref = new Map<string, string>();
  persons.forEach((p, i) => {
    personXref.set(p.id, `@I${i + 1}@`);
  });

  const familyXref = new Map<string, string>();
  families.forEach((f, i) => {
    familyXref.set(f.id, `@F${i + 1}@`);
  });

  // Index events by personId and familyId
  const eventsByPerson = new Map<string, GedcomExportEvent[]>();
  const eventsByFamily = new Map<string, GedcomExportEvent[]>();
  for (const evt of events) {
    if (evt.personId) {
      const list = eventsByPerson.get(evt.personId) ?? [];
      list.push(evt);
      eventsByPerson.set(evt.personId, list);
    }
    if (evt.familyId) {
      const list = eventsByFamily.get(evt.familyId) ?? [];
      list.push(evt);
      eventsByFamily.set(evt.familyId, list);
    }
  }

  // Build FAMS and FAMC indexes
  const famsForPerson = new Map<string, string[]>(); // personId → familyIds where they are a partner
  const famcForPerson = new Map<string, string[]>(); // personId → familyIds where they are a child

  for (const fam of families) {
    if (fam.partner1Id) {
      const list = famsForPerson.get(fam.partner1Id) ?? [];
      list.push(fam.id);
      famsForPerson.set(fam.partner1Id, list);
    }
    if (fam.partner2Id) {
      const list = famsForPerson.get(fam.partner2Id) ?? [];
      list.push(fam.id);
      famsForPerson.set(fam.partner2Id, list);
    }
  }

  for (const cl of childLinks) {
    const list = famcForPerson.get(cl.personId) ?? [];
    list.push(cl.familyId);
    famcForPerson.set(cl.personId, list);
  }

  // --- HEAD ---
  lines.push('0 HEAD');
  lines.push('1 SOUR Ancstra');
  lines.push('1 GEDC');
  lines.push('2 VERS 5.5.1');
  lines.push('2 FORM LINEAGE-LINKED');
  lines.push('1 CHAR UTF-8');

  // --- INDI records ---
  for (const person of persons) {
    const xref = personXref.get(person.id)!;
    const isRedacted =
      mode === 'shareable' &&
      (presumedLivingIds?.has(person.id) ?? person.isLiving);

    lines.push(`0 ${xref} INDI`);

    if (isRedacted) {
      lines.push('1 NAME Living //');
    } else {
      lines.push(`1 NAME ${person.givenName} /${person.surname}/`);
      lines.push(`2 GIVN ${person.givenName}`);
      lines.push(`2 SURN ${person.surname}`);
    }

    lines.push(`1 SEX ${person.sex}`);

    // Person notes (never for redacted persons)
    if (!isRedacted) {
      const note = notesByPersonId?.get(person.id);
      if (note) lines.push(...noteToGedcomLines(note, true));
    }

    // Person events (skip for redacted living persons)
    if (!isRedacted) {
      const personEvents = eventsByPerson.get(person.id) ?? [];
      for (const evt of personEvents) {
        const tag = getGedcomTag(evt.eventType);
        lines.push(`1 ${tag}`);
        if (evt.dateOriginal) {
          lines.push(`2 DATE ${evt.dateOriginal}`);
        }
        if (evt.placeText) {
          lines.push(`2 PLAC ${evt.placeText}`);
        }
      }
    }

    // FAMS references
    const famsList = famsForPerson.get(person.id) ?? [];
    for (const famId of famsList) {
      const famRef = familyXref.get(famId);
      if (famRef) lines.push(`1 FAMS ${famRef}`);
    }

    // FAMC references
    const famcList = famcForPerson.get(person.id) ?? [];
    for (const famId of famcList) {
      const famRef = familyXref.get(famId);
      if (famRef) lines.push(`1 FAMC ${famRef}`);
    }
  }

  // --- FAM records ---
  for (const fam of families) {
    const xref = familyXref.get(fam.id)!;
    lines.push(`0 ${xref} FAM`);

    if (fam.partner1Id) {
      const ref = personXref.get(fam.partner1Id);
      if (ref) lines.push(`1 HUSB ${ref}`);
    }
    if (fam.partner2Id) {
      const ref = personXref.get(fam.partner2Id);
      if (ref) lines.push(`1 WIFE ${ref}`);
    }

    // Children
    const children = childLinks.filter((cl) => cl.familyId === fam.id);
    for (const cl of children) {
      const ref = personXref.get(cl.personId);
      if (ref) lines.push(`1 CHIL ${ref}`);
    }

    // Family events (e.g. marriage)
    const famEvents = eventsByFamily.get(fam.id) ?? [];
    for (const evt of famEvents) {
      const tag = getGedcomTag(evt.eventType);
      lines.push(`1 ${tag}`);
      if (evt.dateOriginal) {
        lines.push(`2 DATE ${evt.dateOriginal}`);
      }
      if (evt.placeText) {
        lines.push(`2 PLAC ${evt.placeText}`);
      }
    }
  }

  // --- TRLR ---
  lines.push('0 TRLR');

  // Join with newlines and prepend UTF-8 BOM
  return '\ufeff' + lines.join('\n') + '\n';
}
