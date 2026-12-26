import type { SearchProviderKind } from '@ancstra/db/vocab';

/** The forum whose own search is closed to programs; the search engines cover it well. */
export const FORUM_HOST = 'forum.vgd.ru';

/** How each source is named in the search log. The log is shared with the connector, so the names are not translated. */
const SOURCE_IN_LOG: Record<string, { kind: SearchProviderKind; label: string }> = {
  web_search: { kind: 'other', label: 'Web' },
  domain_search: { kind: 'other', label: FORUM_HOST },
  nara: { kind: 'archive', label: 'NARA' },
  chronicling_america: { kind: 'library', label: 'Chronicling America' },
};

/** One search is one line of the log, whichever sources it asked. */
export function logEntryFor(sources: readonly string[]): { providerKind: SearchProviderKind; providerLabel: string | null } {
  const named = sources.flatMap((s) => SOURCE_IN_LOG[s] ?? []);
  return {
    providerKind: named.length === 1 ? named[0]!.kind : 'other',
    providerLabel: named.map((s) => s.label).join(', ') || null,
  };
}
