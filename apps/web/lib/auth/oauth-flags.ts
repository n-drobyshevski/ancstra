/**
 * OAuth sign-in is off unless explicitly enabled. Both the server (provider
 * registration in auth.ts) and the client (OAuthButtons) read these, so a
 * button never points at a provider that isn't registered.
 *
 * NEXT_PUBLIC_* values are inlined at build time: changing them needs a rebuild.
 */
export const GOOGLE_LOGIN_ENABLED = process.env.NEXT_PUBLIC_AUTH_GOOGLE === 'true';
export const APPLE_LOGIN_ENABLED = process.env.NEXT_PUBLIC_AUTH_APPLE === 'true';
export const ANY_OAUTH_ENABLED = GOOGLE_LOGIN_ENABLED || APPLE_LOGIN_ENABLED;
