import { isNotNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { researchItems } from '@ancstra/db';
import { ProviderRegistry } from '@ancstra/research';
import { quoteSurnames } from '@ancstra/research/links';
import type { ProviderSearchOutcome, SearchProvider, SearchRequest, SearchResult } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { pageKey } from '@/lib/research/page-key';
import { chooseSources, queryAsSent, searchSources, treeSurnames } from '@/lib/research/search-sources';

// ---------------------------------------------------------------------------
// Short-lived result cache. External archives answer in seconds and the same
// query is re-run constantly (back/forward, toggling sources), so a successful
// provider answer is reused for a few minutes. Process-local is enough: one
// web instance, and a miss only costs the original latency.
// ---------------------------------------------------------------------------
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 300;
const resultCache = new Map<string, { at: number; results: SearchResult[] }>();

function cacheKey(providerId: string, req: SearchRequest): string {
  return `${providerId}|${JSON.stringify(req)}`;
}

function readCache(key: string): SearchResult[] | null {
  const hit = resultCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    resultCache.delete(key);
    return null;
  }
  return hit.results;
}

function writeCache(key: string, results: SearchResult[]) {
  // Empty answers aren't cached: several providers swallow their own errors
  // and return [] on failure.
  if (results.length === 0) return;
  if (resultCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = resultCache.keys().next().value;
    if (oldest !== undefined) resultCache.delete(oldest);
  }
  resultCache.set(key, { at: Date.now(), results });
}

/** Run the search, serving cached sources immediately and the rest live. */
async function searchProviders(
  sources: SearchProvider[],
  req: SearchRequest,
  onSettled: (o: ProviderSearchOutcome) => void,
): Promise<ProviderSearchOutcome[]> {
  const registry = new ProviderRegistry();
  const cached: ProviderSearchOutcome[] = [];
  for (const provider of sources) {
    const hit = readCache(cacheKey(provider.id, req));
    if (hit) cached.push({ providerId: provider.id, providerName: provider.name, status: 'ok', results: hit, durationMs: 0 });
    else registry.register(provider);
  }
  for (const o of cached) onSettled(o);
  const live = await registry.searchEach(req, (o) => {
    if (o.status === 'ok') writeCache(cacheKey(o.providerId, req), o.results);
    onSettled(o);
  });
  return [...cached, ...live];
}

export async function GET(request: Request) {
  try {
    const { familyDb } = await withAuth('ai:research', request);

    const { searchParams } = new URL(request.url);
    const typed = searchParams.get('q')?.trim();
    if (!typed) return NextResponse.json({ error: 'q is required' }, { status: 400 });

    const limit = Number.parseInt(searchParams.get('limit') ?? '', 10);
    const searchRequest: SearchRequest = {
      freeText: quoteSurnames(typed, await treeSurnames(familyDb)),
      limit: Number.isNaN(limit) ? 20 : Math.min(100, Math.max(1, limit)),
    };
    const sources = chooseSources(searchSources(), searchParams.get('providers'));

    // `?stream=1`: NDJSON, one line per source as soon as it answers, so the
    // page can show fast sources while slow ones are still searching.
    //   {"type":"start","providers":[{"id","query"}]}   query: the words as sent
    //   {"type":"provider","providerId","status","results","saved","durationMs"}
    //   {"type":"done"}
    // `saved` maps the address of a result to the record it is already saved as.
    if (searchParams.get('stream') === '1') {
      const saved = await savedPages(familyDb);
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (obj: unknown) => {
            try {
              controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
            } catch {
              // Client went away; keep settling quietly.
            }
          };
          send({
            type: 'start',
            providers: sources.map((s) => ({ id: s.id, query: queryAsSent(s, searchRequest) })),
          });
          try {
            await searchProviders(sources, searchRequest, ({ providerId, status, results, durationMs }) => {
              send({
                type: 'provider', providerId, status, results, durationMs,
                saved: Object.fromEntries(results.flatMap((r) => {
                  const id = saved.get(pageKey(r.url));
                  return id ? [[r.url, id]] : [];
                })),
              });
            });
          } finally {
            send({ type: 'done' });
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          }
        },
      });
      return new Response(stream, {
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-store',
          // Stop proxies (Railway's edge included) from buffering the stream.
          'X-Accel-Buffering': 'no',
        },
      });
    }

    const outcomes = await searchProviders(sources, searchRequest, () => {});
    const results = outcomes.flatMap((o) => o.results);

    return NextResponse.json({ results, count: results.length });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/search GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

/** Records by the page they were saved from; the oldest one when there are several. */
async function savedPages(db: Awaited<ReturnType<typeof withAuth>>['familyDb']): Promise<Map<string, string>> {
  const rows = await db.select({ id: researchItems.id, url: researchItems.url }).from(researchItems).where(isNotNull(researchItems.url)).orderBy(researchItems.createdAt).all();
  const pages = new Map<string, string>();
  for (const r of rows) if (!pages.has(pageKey(r.url!))) pages.set(pageKey(r.url!), r.id);
  return pages;
}
