/** Response shapes shared by several tools. */
import type { SearchAttemptRow } from '@/lib/research/search-attempts';

const SEARCH_NOTES_CAP = 300;

const TEXT_CAP = 200;

/** Long text cut to `cap` characters, with an ellipsis. */
export function clip(text: string | null | undefined, cap = TEXT_CAP): string | null {
  if (!text) return null;
  return text.length > cap ? `${text.slice(0, cap)}…` : text;
}

export function searchLogView(log: { items: SearchAttemptRow[]; hasMore: boolean }) {
  return {
    items: log.items.map((a) => ({
      id: a.id,
      source: a.providerLabel ? `${a.providerKind} (${a.providerLabel})` : a.providerKind,
      query: a.query,
      date: a.searchedAt.toISOString(),
      outcome: a.outcome,
      notes: a.notes && a.notes.length > SEARCH_NOTES_CAP ? `${a.notes.slice(0, SEARCH_NOTES_CAP)}…` : a.notes,
    })),
    truncated: log.hasMore,
  };
}
