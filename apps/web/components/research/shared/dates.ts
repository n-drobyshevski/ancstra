import type { useFormatter } from 'next-intl';

/** A stored moment as a calendar day. UTC, so server and browser print the same text. */
export function formatDay(format: ReturnType<typeof useFormatter>, iso: string): string {
  return format.dateTime(new Date(iso), { dateStyle: 'medium', timeZone: 'UTC' });
}
