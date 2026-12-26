import type { ThreadTimelineCursor } from '@ancstra/research';

/** The cursor as an opaque string for the client. */
export const encodeCursor = (cursor: ThreadTimelineCursor | null): string | null =>
  cursor && Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64');
