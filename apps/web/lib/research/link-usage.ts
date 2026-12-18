// localStorage-backed open counts for research links (pins are server-side). SSR-safe: every
// reader returns an empty value when localStorage is unavailable. Use with
// `useClientHydratedState` (see hooks/use-client-hydrated-state.ts).

const USAGE_KEY = 'ancstra:research-link-usage';
const REGION_KEY = 'ancstra:research-link-region';
const MAX_STATS = 200;

export interface LinkStat {
  count: number;
  last: number;
}

/** Open counts per link key. Pins live on the server (see links-client.ts). */
export interface LinkUsage {
  stats: Record<string, LinkStat>;
}

export const EMPTY_USAGE: LinkUsage = { stats: {} };

export function getLinkUsage(): LinkUsage {
  if (typeof localStorage === 'undefined') return EMPTY_USAGE;
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    if (!raw) return EMPTY_USAGE;
    const p = JSON.parse(raw);
    const stats: Record<string, LinkStat> = {};
    if (p?.stats && typeof p.stats === 'object') {
      for (const [k, v] of Object.entries(p.stats as Record<string, LinkStat>)) {
        if (v && typeof v.count === 'number' && typeof v.last === 'number') stats[k] = { count: v.count, last: v.last };
      }
    }
    return { stats };
  } catch {
    return EMPTY_USAGE;
  }
}

function save(usage: LinkUsage): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
  } catch {
    /* storage full or blocked — usage tracking is best-effort */
  }
}

/** Pure: usage after one open of `key`. */
export function withOpen(usage: LinkUsage, key: string, now = Date.now()): LinkUsage {
  const prev = usage.stats[key];
  let stats = { ...usage.stats, [key]: { count: (prev?.count ?? 0) + 1, last: now } };
  const keys = Object.keys(stats);
  if (keys.length > MAX_STATS) {
    const drop = new Set(
      keys.sort((a, b) => stats[a].last - stats[b].last).slice(0, keys.length - MAX_STATS),
    );
    stats = Object.fromEntries(Object.entries(stats).filter(([k]) => !drop.has(k)));
  }
  return { stats };
}

export function recordOpen(key: string): LinkUsage {
  const next = withOpen(getLinkUsage(), key);
  save(next);
  return next;
}

export const MAX_FREQUENT = 6;

/**
 * Keys for the "Your links" section, in display order:
 * pinned (server order) → custom links (not pinned) → up to 6 most-opened
 * unpinned built-ins (ties broken by most recent open).
 * Only keys present in `available` are returned.
 */
export function selectYourLinks(
  available: { key: string; custom: boolean }[],
  pinnedKeys: string[],
  usage: LinkUsage,
): string[] {
  const byKey = new Set(available.map((l) => l.key));
  const pinned = pinnedKeys.filter((k) => byKey.has(k));
  const pinnedSet = new Set(pinned);
  const custom = available.filter((l) => l.custom && !pinnedSet.has(l.key)).map((l) => l.key);
  const frequent = available
    .filter((l) => !l.custom && !pinnedSet.has(l.key) && (usage.stats[l.key]?.count ?? 0) > 0)
    .sort((a, b) => {
      const sa = usage.stats[a.key];
      const sb = usage.stats[b.key];
      return sb.count - sa.count || sb.last - sa.last;
    })
    .slice(0, MAX_FREQUENT)
    .map((l) => l.key);
  return [...pinned, ...custom, ...frequent];
}

export function getSavedRegion(): string {
  if (typeof localStorage === 'undefined') return 'all';
  try {
    return localStorage.getItem(REGION_KEY) ?? 'all';
  } catch {
    return 'all';
  }
}

export function saveRegion(region: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(REGION_KEY, region);
  } catch {
    /* ignore */
  }
}
