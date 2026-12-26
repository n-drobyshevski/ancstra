import { cacheLife, cacheTag } from 'next/cache';
import { listFactsheetEntries } from '@ancstra/research';
import { getFamilyDb } from '../db';

/** Open factsheets, as the Factsheets page counts them. For the sidebar badge. */
export async function getCachedFactsheetCount(dbFilename: string): Promise<number> {
  'use cache';
  cacheLife('dashboard');
  cacheTag('factsheets', 'factsheet-count');

  const entries = await listFactsheetEntries(await getFamilyDb(dbFilename));
  return entries.filter((f) => f.status === 'draft' || f.status === 'ready').length;
}
