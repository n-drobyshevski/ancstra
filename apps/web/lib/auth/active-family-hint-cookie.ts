/**
 * Client-readable mirror of the active family id. The proxy sets it on every
 * response whose family differs from the cookie, next to the httpOnly
 * `active-family` cookie that actually selects the family database.
 * Only ever a hint: the server re-checks membership on every request.
 */
export const ACTIVE_FAMILY_HINT_COOKIE = 'ancstra-active-family';

/** Parse the hint from a `document.cookie` string. */
export function readActiveFamilyHint(cookieString: string): string | null {
  for (const part of cookieString.split(';')) {
    const [rawName, ...rest] = part.trim().split('=');
    if (rawName === ACTIVE_FAMILY_HINT_COOKIE) {
      const value = decodeURIComponent(rest.join('='));
      return value || null;
    }
  }
  return null;
}
