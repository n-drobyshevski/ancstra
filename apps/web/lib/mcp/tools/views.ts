/** Response shapes shared by several tools. */
import type { SearchAttemptRow } from '@/lib/research/search-attempts';

const SEARCH_NOTES_CAP = 300;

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
