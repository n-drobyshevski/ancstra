import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import {
  ProviderRegistry,
  MockProvider,
  NARAProvider,
  ChroniclingAmericaProvider,
  createWebSearchProvider,
} from '@ancstra/research';
import type { SearchRequest, SearchResult, ProviderSearchOutcome } from '@ancstra/research';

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

/** Run the search, serving cached providers immediately and the rest live. */
async function searchProviders(
  registry: ProviderRegistry,
  req: SearchRequest,
  onSettled: (o: ProviderSearchOutcome) => void,
): Promise<ProviderSearchOutcome[]> {
  const cached: ProviderSearchOutcome[] = [];
  for (const provider of registry.listEnabled()) {
    const hit = readCache(cacheKey(provider.id, req));
    if (hit) {
      cached.push({ providerId: provider.id, providerName: provider.name, status: 'ok', results: hit, durationMs: 0 });
      registry.setEnabled(provider.id, false);
    }
  }
  for (const o of cached) onSettled(o);
  const live = await registry.searchEach(req, (o) => {
    if (o.status === 'ok') writeCache(cacheKey(o.providerId, req), o.results);
    onSettled(o);
  });
  return [...cached, ...live];
}

function buildRegistry(providerIds?: string[]): ProviderRegistry {
  const registry = new ProviderRegistry();

  // In dev mode, register MockProvider
  if (process.env.NODE_ENV === 'development') {
    registry.register(new MockProvider());
  }

  registry.register(new NARAProvider());
  registry.register(new ChroniclingAmericaProvider());

  const webSearch = createWebSearchProvider();
  if (webSearch) {
    registry.register(webSearch);
  }

  // If specific providers requested, disable all others
  if (providerIds && providerIds.length > 0) {
    const requestedSet = new Set(providerIds);
    for (const p of registry.listAll()) {
      if (!requestedSet.has(p.id)) {
        registry.setEnabled(p.id, false);
      }
    }
  }

  return registry;
}

export async function GET(request: Request) {
  try {
    await withAuth('ai:research', request);

    const { searchParams } = new URL(request.url);

    const q = searchParams.get('q');
    const givenName = searchParams.get('givenName');
    const surname = searchParams.get('surname');
    const birthYear = searchParams.get('birthYear');
    const birthPlace = searchParams.get('birthPlace');
    const providers = searchParams.get('providers');
    const limit = searchParams.get('limit');

    // Must have at least one search criterion
    if (!q && !givenName && !surname) {
      return NextResponse.json(
        { error: 'At least one search parameter (q, givenName, or surname) is required' },
        { status: 400 }
      );
    }

    const searchRequest: SearchRequest = {
      freeText: q ?? undefined,
      givenName: givenName ?? undefined,
      surname: surname ?? undefined,
      birthYear: birthYear ? parseInt(birthYear, 10) : undefined,
      birthPlace: birthPlace ?? undefined,
      limit: limit ? Math.min(100, Math.max(1, parseInt(limit, 10))) : 20,
    };

    const providerIds = providers
      ? providers.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;

    const registry = buildRegistry(providerIds);

    // `?stream=1`: NDJSON, one line per provider as soon as it answers, so the
    // page can show fast sources while slow ones are still searching.
    //   {"type":"start","providers":[{"id","name"}]}
    //   {"type":"provider","providerId","providerName","status","results","durationMs"}
    //   {"type":"done"}
    if (searchParams.get('stream') === '1') {
      const encoder = new TextEncoder();
      const providersList = registry
        .listEnabled()
        .map((p) => ({ id: p.id, name: p.name }));
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (obj: unknown) => {
            try {
              controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
            } catch {
              // Client went away; keep settling quietly.
            }
          };
          send({ type: 'start', providers: providersList });
          try {
            await searchProviders(registry, searchRequest, (o) => {
              const { error: _error, ...rest } = o;
              send({ type: 'provider', ...rest });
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

    const outcomes = await searchProviders(registry, searchRequest, () => {});
    const results = outcomes.flatMap((o) => o.results);

    return NextResponse.json({ results, count: results.length });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/search GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
