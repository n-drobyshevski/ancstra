import { and, eq, isNull } from 'drizzle-orm';
import { factsheets, persons, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import { createFact, createFactsheet, getResearchItem } from '@ancstra/research';
import { htmlToText, looksLikeHtml } from '@ancstra/research/read-page';
import type { RecordFactInput } from '@/lib/validators/research-items';

export type FactProblem = 'record_gone' | 'person_gone' | 'factsheet_closed' | 'quote_not_in_text';
export class FactProblemError extends Error {
  constructor(public problem: FactProblem) { super(problem); }
}

/** The saved words of a record. Some old records hold the page's HTML. */
export const recordText = (stored: string | null): string | null =>
  (stored && looksLikeHtml(stored) ? htmlToText(stored) : stored?.trim()) || null;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Write down what a record says about somebody; a new name starts a factsheet. */
export async function addRecordFact(db: FamilyDatabase, recordId: string, input: RecordFactInput, userId: string) {
  return withFamilyTransaction(db, async (tx) => {
    const record = await getResearchItem(tx, recordId);
    if (!record) throw new FactProblemError('record_gone');
    const text = recordText(record.fullText);
    // A quote is the proof of the fact, so it has to be the source's own words.
    if (input.quote && text && !oneLine(text).includes(oneLine(input.quote))) throw new FactProblemError('quote_not_in_text');

    let subject: { personId: string } | { factsheetId: string };
    if ('personId' in input.about) {
      const { personId } = input.about;
      const person = await tx.select({ id: persons.id }).from(persons).where(and(eq(persons.id, personId), isNull(persons.deletedAt))).get();
      if (!person) throw new FactProblemError('person_gone');
      subject = { personId };
    } else if ('factsheetId' in input.about) {
      const { factsheetId } = input.about;
      const sheet = await tx.select({ status: factsheets.status }).from(factsheets).where(eq(factsheets.id, factsheetId)).get();
      if (sheet?.status !== 'draft' && sheet?.status !== 'ready') throw new FactProblemError('factsheet_closed');
      subject = { factsheetId };
    } else {
      const sheet = await createFactsheet(tx, { title: input.about.newName, entityType: 'person', createdBy: userId });
      subject = { factsheetId: sheet.id };
    }

    const fact = await createFact(tx, {
      ...subject,
      factType: input.type, factValue: input.value, quote: input.quote || undefined, confidence: input.confidence,
      researchItemId: recordId, provenance: 'derived', extractionMethod: 'manual',
    });
    return { id: fact!.id, factsheetId: 'factsheetId' in subject ? subject.factsheetId : null };
  });
}
