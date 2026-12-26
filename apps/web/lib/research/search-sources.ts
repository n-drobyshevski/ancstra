import { sql } from 'drizzle-orm';
import type { FamilyDatabase } from '@ancstra/db';
import {
  ChroniclingAmericaProvider, createWebSearchAdapter, DomainSearchProvider, MockProvider, NARAProvider, WebSearchProvider,
  type SearchProvider, type SearchRequest,
} from '@ancstra/research';
import { buildGenealogyQuery } from '@ancstra/research/links';
import { FORUM_HOST } from './source-log';

/** Sources this server can search right now. The first one is searched unless the person chooses others. */
export function searchSources(): SearchProvider[] {
  const adapter = createWebSearchAdapter();
  return [
    ...(adapter ? [new WebSearchProvider(adapter), new DomainSearchProvider(adapter, [FORUM_HOST])] : []),
    ...(process.env.NARA_API_KEY?.trim() ? [new NARAProvider()] : []),
    new ChroniclingAmericaProvider(),
    ...(process.env.NODE_ENV === 'development' ? [new MockProvider()] : []),
  ];
}

/** The sources named in `ids` ("web_search,nara"), or the first one when none of them exists. */
export function chooseSources(available: SearchProvider[], ids: string | null | undefined): SearchProvider[] {
  const wanted = new Set((ids ?? '').split(',').map((s) => s.trim()));
  const chosen = available.filter((s) => wanted.has(s.id));
  return chosen.length > 0 ? chosen : available.slice(0, 1);
}

/** The words one source is asked for, which can be fewer than the person typed. */
export function queryAsSent(source: SearchProvider, request: SearchRequest): string {
  return source instanceof DomainSearchProvider ? source.buildQuery(request) : buildGenealogyQuery(request);
}

/** Every surname in the tree, in any of a person's names. */
export async function treeSurnames(db: FamilyDatabase): Promise<string[]> {
  const rows = await db.all<{ surname: string }>(sql`
    SELECT DISTINCT n.surname FROM person_names n
    JOIN persons p ON p.id = n.person_id AND p.deleted_at IS NULL
    WHERE length(n.surname) > 2
  `);
  return rows.map((r) => r.surname);
}
