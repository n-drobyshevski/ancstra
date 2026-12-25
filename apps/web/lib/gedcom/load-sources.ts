import { sourceCitations, sources, personNames, type Database } from '@ancstra/db';
import { eq } from 'drizzle-orm';
import type { GedcomExportSources } from './sources';

/** Sources and citations for a GEDCOM export. A citation of a name counts as the person's. */
export async function loadExportSources(db: Database): Promise<GedcomExportSources> {
  const [sourceRows, citationRows] = await Promise.all([
    db
      .select({
        id: sources.id,
        title: sources.title,
        author: sources.author,
        publisher: sources.publisher,
        publicationDate: sources.publicationDate,
        repositoryName: sources.repositoryName,
        repositoryUrl: sources.repositoryUrl,
      })
      .from(sources)
      .all(),
    db
      .select({
        sourceId: sourceCitations.sourceId,
        citationDetail: sourceCitations.citationDetail,
        citationText: sourceCitations.citationText,
        personId: sourceCitations.personId,
        eventId: sourceCitations.eventId,
        familyId: sourceCitations.familyId,
        namePersonId: personNames.personId,
      })
      .from(sourceCitations)
      .leftJoin(personNames, eq(sourceCitations.personNameId, personNames.id))
      .all(),
  ]);
  return {
    sources: sourceRows,
    citations: citationRows.map(({ namePersonId, ...c }) => ({ ...c, personId: c.personId ?? namePersonId })),
  };
}
