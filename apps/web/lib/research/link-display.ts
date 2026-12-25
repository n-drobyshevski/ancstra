import type { LinkContext, ResearchLinkRegion } from '@ancstra/research/links';

/** Short region labels used by the filter chips and group headers. */
export const REGION_CHIP_LABELS: Record<ResearchLinkRegion, string> = {
  'by-lt': 'Belarus & Lithuania',
  'ru-ua': 'Russia & Ukraine',
  pl: 'Poland',
  global: 'Global',
  web: 'Web search',
};

/** Hostname without "www.", or '' when the URL can't be parsed (placeholders are neutralised first). */
export function hostOf(url: string): string {
  try {
    return new URL(url.replace(/\{[^{}]*\}/g, 'x')).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** True when opening the link will carry the person's details (href differs from its un-filled form). */
export function isPrefilled(href: string, baseHref: string, hasContext: boolean): boolean {
  return hasContext && href !== baseHref;
}

/** Case-insensitive substring match over name, notes, hostname and category label. Works for Cyrillic. */
export function matchesQuery(
  link: { name: string; notes?: string; host: string; categoryLabel: string },
  query: string,
): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return [link.name, link.notes ?? '', link.host, link.categoryLabel].some((f) =>
    f.toLocaleLowerCase().includes(q),
  );
}

/** "Иван Иванов · b. 1890 · Минск" — what the links will send. Empty string if there is no name. */
export function contextSummary(ctx?: LinkContext): string {
  if (!ctx) return '';
  const name = [ctx.given, ctx.surname].filter(Boolean).join(' ').trim();
  if (!name) return '';
  const parts = [name];
  if (ctx.birthYear) parts.push(`b. ${ctx.birthYear}`);
  if (ctx.deathYear) parts.push(`d. ${ctx.deathYear}`);
  if (ctx.place) parts.push(ctx.place);
  return parts.join(' · ');
}
