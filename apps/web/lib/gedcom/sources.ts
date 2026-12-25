import { textToGedcomLines } from './text-lines';

export interface GedcomExportSource {
  id: string;
  title: string;
  author: string | null;
  publisher: string | null;
  publicationDate: string | null;
  repositoryName: string | null;
  repositoryUrl: string | null;
}

/** A citation hangs on one person, event or family. */
export interface GedcomExportCitation {
  sourceId: string;
  citationDetail: string | null;
  citationText: string | null;
  personId: string | null;
  eventId: string | null;
  familyId: string | null;
}

export interface GedcomExportSources {
  sources: GedcomExportSource[];
  citations: GedcomExportCitation[];
}

/**
 * Writes `SOUR` citations and collects the source records they point to. Only
 * a cited source gets a record, so the sources of people left out or redacted
 * never reach the file.
 *
 * @param conc 5.5.1 splits long lines with CONC; 7.0 has no CONC.
 */
export function createSourceWriter(data: GedcomExportSources | undefined, conc: boolean) {
  const byId = new Map(data?.sources.map((s) => [s.id, s]));
  const byOwner = new Map<string, GedcomExportCitation[]>();
  for (const c of data?.citations ?? []) {
    const owner = c.eventId ?? c.personId ?? c.familyId;
    if (!owner) continue;
    const list = byOwner.get(owner) ?? [];
    list.push(c);
    byOwner.set(owner, list);
  }
  const xrefs = new Map<string, string>();

  return {
    /** Citation lines for a person, event or family id, starting at `level`. */
    citationLines(ownerId: string, level: number): string[] {
      const out: string[] = [];
      for (const c of byOwner.get(ownerId) ?? []) {
        if (!byId.has(c.sourceId)) continue;
        const xref = xrefs.get(c.sourceId) ?? `@S${xrefs.size + 1}@`;
        xrefs.set(c.sourceId, xref);
        out.push(`${level} SOUR ${xref}`);
        if (c.citationDetail) out.push(...textToGedcomLines(level + 1, 'PAGE', c.citationDetail, conc));
        if (c.citationText) {
          out.push(`${level + 1} DATA`, ...textToGedcomLines(level + 2, 'TEXT', c.citationText, conc));
        }
      }
      return out;
    },

    /** `0 @Sn@ SOUR` records for every source cited so far. */
    recordLines(): string[] {
      const out: string[] = [];
      for (const [id, xref] of xrefs) {
        const s = byId.get(id)!;
        out.push(`0 ${xref} SOUR`, ...textToGedcomLines(1, 'TITL', s.title, conc));
        if (s.author) out.push(...textToGedcomLines(1, 'AUTH', s.author, conc));
        const publication = [s.publisher, s.publicationDate].filter(Boolean).join(', ');
        if (publication) out.push(...textToGedcomLines(1, 'PUBL', publication, conc));
        const repository = [s.repositoryName, s.repositoryUrl].filter(Boolean).join('\n');
        if (repository) out.push(...textToGedcomLines(1, 'NOTE', repository, conc));
      }
      return out;
    },
  };
}
