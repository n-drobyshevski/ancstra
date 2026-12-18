import { buildGenealogyQuery } from '../providers/web-search/query';
import type { LinkContext, ResearchLink } from './types';

export const LINK_PLACEHOLDERS = [
  'given',
  'surname',
  'fullName',
  'birthYear',
  'deathYear',
  'place',
  'query',
] as const;

const PLACEHOLDER_RE = /\{([^{}]*)\}/g;
const KNOWN = new Set<string>(LINK_PLACEHOLDERS);

function clean(v: string | number | undefined | null): string {
  return v === undefined || v === null ? '' : String(v).trim();
}

function placeholderValues(ctx: LinkContext): Record<string, string> {
  const given = clean(ctx.given);
  const surname = clean(ctx.surname);
  const birthYear = clean(ctx.birthYear);
  const deathYear = clean(ctx.deathYear);
  const place = clean(ctx.place);
  return {
    given,
    surname,
    fullName: [given, surname].filter(Boolean).join(' '),
    birthYear,
    deathYear,
    place,
    query:
      given || surname
        ? buildGenealogyQuery({ givenName: given, surname, birthYear, deathYear, birthPlace: place })
        : '',
  };
}

/**
 * Fill a URL template with context values. Each value is URI-encoded; query
 * parameters whose value ends up empty are dropped.
 */
function fillTemplate(template: string, ctx: LinkContext): string {
  const values = placeholderValues(ctx);
  const qIndex = template.indexOf('?');
  const hashIndex = template.indexOf('#');
  const fill = (s: string) =>
    s.replace(PLACEHOLDER_RE, (_m, name: string) => encodeURIComponent(values[name] ?? ''));

  if (qIndex === -1 || (hashIndex !== -1 && hashIndex < qIndex)) return fill(template);

  const base = template.slice(0, qIndex);
  const rest = template.slice(qIndex + 1);
  const hash = rest.indexOf('#');
  const queryPart = hash === -1 ? rest : rest.slice(0, hash);
  const fragment = hash === -1 ? '' : rest.slice(hash);

  const kept = queryPart
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) return pair;
      const key = pair.slice(0, eq);
      const rawValue = pair.slice(eq + 1);
      const value = fill(rawValue);
      // Empty after substitution → drop the parameter (only when it used a placeholder).
      if (value === '' && rawValue !== '') return null;
      return `${key}=${value}`;
    })
    .filter((p): p is string => p !== null);

  return fill(base) + (kept.length ? `?${kept.join('&')}` : '') + fragment;
}

/**
 * Build the URL to open for a link.
 * - ResearchLink: returns `homeUrl` when there is no template, no context, or
 *   the context carries no name.
 * - Bare template string (custom links have no separate home page): with no
 *   usable context the placeholders are filled with empty values, so empty
 *   query params are dropped and the URL still opens.
 */
export function buildLinkUrl(
  link: Pick<ResearchLink, 'homeUrl' | 'searchTemplate'> | string,
  ctx?: LinkContext,
): string {
  const hasName = !!ctx && (clean(ctx.given) !== '' || clean(ctx.surname) !== '');
  if (typeof link === 'string') {
    if (!link) return '';
    return fillTemplate(link, hasName ? ctx : {});
  }
  if (!link.searchTemplate || !hasName) return link.homeUrl;
  return fillTemplate(link.searchTemplate, ctx);
}

/** Returns an error message, or null when the template is acceptable. */
export function validateUrlTemplate(template: string): string | null {
  const t = template.trim();
  if (!t) return 'URL template is required';
  // Validate scheme with placeholders neutralised so "{x}" doesn't break parsing.
  const unknown: string[] = [];
  for (const m of t.matchAll(PLACEHOLDER_RE)) {
    if (!KNOWN.has(m[1])) unknown.push(`{${m[1]}}`);
  }
  if (unknown.length > 0) {
    return `Unknown placeholder: ${unknown.join(', ')}`;
  }
  if (/[{}]/.test(t.replace(PLACEHOLDER_RE, ''))) return 'Unbalanced braces in URL template';
  let url: URL;
  try {
    url = new URL(t.replace(PLACEHOLDER_RE, 'x'));
  } catch {
    return 'Not a valid URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'Only http and https URLs are allowed';
  }
  return null;
}
