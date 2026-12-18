import type { SearchProvider, SearchRequest, SearchResult } from '../providers/types';
import { ProviderUnavailableError } from '../providers/errors';
import { RateLimiter } from '../providers/rate-limiter';
import { DEFAULT_PROVIDER_TIMEOUT_MS } from '../providers/registry';
import { RESEARCH_LINKS } from '../links/catalog';
import { buildLinkUrl } from '../links/build-url';
import type { LinkContext, ResearchLink, ResearchLinkRegion } from '../links/types';
import { ARCHIVE_ACCESS } from './access';

export type SourceStatus = 'found' | 'empty' | 'unavailable' | 'manual';
export type ArchiveRegion = Exclude<ResearchLinkRegion, 'web'>;

export interface ArchiveSearchInput {
  /** Free-text query sent to automated providers. */
  query: string;
  givenName?: string;
  surname?: string;
  birthYear?: number;
  place?: string;
  /** Narrows manual links (and US-only providers) to this region. `global` sources always apply. */
  region?: ArchiveRegion;
  /** Alternative spellings of the surname, supplied by the caller. Never generated here. */
  surnameVariants?: string[];
  /** Provider ids to ask. Default: every provider passed in, minus those out of region. */
  providers?: string[];
  maxResults?: number;
}

export interface ArchiveSourceStatus {
  id: string;
  name: string;
  kind: 'automated' | 'manual';
  status: SourceStatus;
  /** Manual sources only: `blocked` = a captcha, login, bot check or robots.txt rule stands in the way. */
  access?: 'manual' | 'blocked';
  /** Why it is unavailable, or the survey note for a manual source. */
  reason?: string;
  count?: number;
  /** Prefilled search URL (manual sources). */
  url?: string;
  /** True when `url` carries the person's name; false when it is only the home page. */
  prefilled?: boolean;
  /** One prefilled URL per caller-supplied surname variant. */
  variantUrls?: Array<{ surname: string; url: string }>;
  /** False when the survey could not reach the site, so the verdict is a default. */
  surveyed?: boolean;
}

export interface ArchiveSearchResponse {
  sources: ArchiveSourceStatus[];
  results: Array<{ providerId: string; title: string; url: string; snippet: string; relevanceScore?: number }>;
  totalResults: number;
  skipped: Array<{ id: string; reason: string }>;
  warnings: string[];
}

export interface SearchArchivesOptions {
  /** Per-query timeout. */
  timeoutMs?: number;
  /** Replaces the built-in spacing between requests to a host (tests). */
  limiters?: Record<string, { acquire(): Promise<void> }>;
  catalog?: ResearchLink[];
}

export const MAX_SURNAME_VARIANTS = 3;

/** Regions a provider is useful for. Anything not listed works everywhere. */
const PROVIDER_REGIONS: Record<string, ArchiveRegion[]> = {
  nara: ['global'],
  chronicling_america: ['global'],
};

/** Minimum gap between requests per provider. WikiTree's terms cap the request rate; its robots.txt asks for 4 s. */
const MIN_INTERVAL_MS: Record<string, number> = {
  nara: 2000,
  chronicling_america: 2000,
  wikitree: 4000,
};

/** Catalogue entries that have a provider here; the manual link is the fallback when it is down. */
const CATALOG_TO_PROVIDER: Record<string, string> = { wikitree: 'wikitree' };

const sharedLimiters = new Map<string, RateLimiter>();
function limiterFor(id: string): { acquire(): Promise<void> } | null {
  const gap = MIN_INTERVAL_MS[id];
  if (!gap) return null;
  let l = sharedLimiters.get(id);
  if (!l) {
    l = new RateLimiter(60_000 / gap, 1);
    sharedLimiters.set(id, l);
  }
  return l;
}

function cleanVariants(variants: string[] | undefined, surname: string | undefined): string[] {
  const seen = new Set<string>(surname ? [surname.trim().toLowerCase()] : []);
  const out: string[] = [];
  for (const v of variants ?? []) {
    const t = v.trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out.slice(0, MAX_SURNAME_VARIANTS);
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProviderUnavailableError('timed out')), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function reasonOf(err: unknown): string {
  return err instanceof ProviderUnavailableError ? err.message : 'request failed';
}

async function runProvider(
  provider: SearchProvider,
  requests: SearchRequest[],
  maxResults: number,
  opts: SearchArchivesOptions,
): Promise<ArchiveSourceStatus & { found: SearchResult[] }> {
  const base = { id: provider.id, name: provider.name, kind: 'automated' as const };
  const limiter = opts.limiters?.[provider.id] ?? limiterFor(provider.id);
  const call = (provider.searchStrict ?? provider.search).bind(provider);
  const found: SearchResult[] = [];
  const seen = new Set<string>();
  let failures = 0;
  let firstError = '';

  for (const request of requests) {
    try {
      const rows = await withTimeout(
        (async () => {
          await limiter?.acquire();
          return call(request);
        })(),
        opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      );
      for (const r of rows) {
        const key = r.url || r.externalId;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push(r);
      }
    } catch (err) {
      failures += 1;
      firstError ||= reasonOf(err);
    }
  }

  const trimmed = found.slice(0, maxResults);
  if (failures === requests.length) {
    return { ...base, status: 'unavailable', reason: firstError, count: 0, found: [] };
  }
  return {
    ...base,
    status: trimmed.length > 0 ? 'found' : 'empty',
    count: trimmed.length,
    ...(failures > 0 ? { reason: `${failures} of ${requests.length} queries failed: ${firstError}` } : {}),
    found: trimmed,
  };
}

function manualEntry(
  link: ResearchLink,
  ctx: LinkContext,
  variants: string[],
  access: 'manual' | 'blocked',
  reason: string,
  surveyed: boolean,
): ArchiveSourceStatus {
  const url = buildLinkUrl(link, ctx);
  const prefilled = url !== link.homeUrl;
  const entry: ArchiveSourceStatus = {
    id: link.id,
    name: link.name,
    kind: 'manual',
    status: 'manual',
    access,
    reason,
    url,
    prefilled,
    surveyed,
  };
  if (prefilled && variants.length > 0) {
    entry.variantUrls = variants.map((v) => ({ surname: v, url: buildLinkUrl(link, { ...ctx, surname: v }) }));
  }
  return entry;
}

/**
 * Ask every automated provider, never letting one failure break the rest, and
 * add a prefilled manual link for each catalogue source that is not automated
 * and is relevant to `region`.
 */
export async function searchArchives(
  providers: SearchProvider[],
  input: ArchiveSearchInput,
  opts: SearchArchivesOptions = {},
): Promise<ArchiveSearchResponse> {
  const maxResults = input.maxResults ?? 10;
  const warnings: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  const variants = cleanVariants(input.surnameVariants, input.surname);
  if (variants.length > 0 && !input.surname) {
    warnings.push('surname_variants need a surname; automated sources searched the plain query only.');
  }
  const given = (input.surnameVariants ?? []).filter((v) => v.trim()).length;
  if (input.surname && given > variants.length) {
    warnings.push(`Ignored ${given - variants.length} surname variant(s): duplicates or more than ${MAX_SURNAME_VARIANTS}.`);
  }

  const requests: SearchRequest[] = [{ freeText: input.query, limit: maxResults }];
  if (input.surname) {
    for (const v of variants) {
      requests.push({ givenName: input.givenName, surname: v, limit: maxResults });
    }
  }

  const requested = input.providers ? new Set(input.providers) : null;
  const selected: SearchProvider[] = [];
  for (const p of providers) {
    if (requested && !requested.has(p.id)) continue;
    const regions = PROVIDER_REGIONS[p.id];
    if (!requested && input.region && regions && !regions.includes(input.region)) {
      skipped.push({ id: p.id, reason: `not relevant to region ${input.region}; ask for it in providers to run it anyway` });
      continue;
    }
    selected.push(p);
  }
  const sources: ArchiveSourceStatus[] = [];
  for (const id of requested ?? []) {
    if (!providers.some((p) => p.id === id)) {
      sources.push({ id, name: id, kind: 'automated', status: 'unavailable', reason: 'not configured on this server', count: 0 });
    }
  }

  const settled = await Promise.all(selected.map((p) => runProvider(p, requests, maxResults, opts)));
  const results: ArchiveSearchResponse['results'] = [];
  for (const s of settled) {
    const { found, ...status } = s;
    sources.push(status);
    for (const r of found) {
      results.push({
        providerId: r.providerId,
        title: r.title,
        url: r.url,
        snippet: r.snippet,
        relevanceScore: r.relevanceScore,
      });
    }
  }

  if (input.region) {
    const ctx: LinkContext = {
      given: input.givenName,
      surname: input.surname,
      birthYear: input.birthYear,
      place: input.place,
    };
    const hasName = !!(input.givenName || input.surname);
    if (!hasName) warnings.push('No given_name or surname supplied: manual links open the site home page, not a search.');
    const ok = new Map(sources.filter((s) => s.status !== 'unavailable').map((s) => [s.id, true]));
    for (const link of opts.catalog ?? RESEARCH_LINKS) {
      if (link.region === 'web') continue;
      if (link.region !== input.region && link.region !== 'global') continue;
      const access = ARCHIVE_ACCESS[link.id];
      if (!access) {
        sources.push(manualEntry(link, ctx, variants, 'manual', 'Not covered by the access survey.', false));
        continue;
      }
      if (access.verdict === 'automate') {
        // Automated in this tool: link only when its provider did not answer.
        const providerId = CATALOG_TO_PROVIDER[link.id];
        if (providerId && ok.has(providerId)) continue;
        sources.push(manualEntry(link, ctx, variants, 'manual', 'Automated search was unavailable or not run; open it by hand.', access.checked));
        continue;
      }
      sources.push(manualEntry(link, ctx, variants, access.verdict, access.reason, access.checked));
    }
  } else {
    warnings.push('Pass region (by-lt, ru-ua, pl or global) to get ready-made manual search links for sources that cannot be queried automatically.');
  }

  return { sources, results, totalResults: results.length, skipped, warnings };
}
