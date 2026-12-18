import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { centralSchema, type CentralDatabase } from '@ancstra/db';
import {
  MAX_ACTIVE_MCP_TOKENS,
  MCP_SCOPES,
  generateMcpToken,
  hashMcpToken,
  parseMcpScopes,
  type McpScope,
} from './tokens';

/**
 * OAuth 2.1 authorization server for the MCP endpoint (ADR-020), so the
 * claude.ai web, desktop and mobile apps can add Ancstra as a custom
 * connector. They cannot send a fixed bearer header; they discover this
 * server from the 401 on /api/mcp, register themselves (RFC 7591), send the
 * user through the consent page, and exchange the code with PKCE.
 *
 * A grant is one `mcp_tokens` row, so it shows up and is revoked in
 * Settings → Labs next to personal tokens, and `/api/mcp` verifies its
 * access token with the same `verifyMcpToken` as before. Access tokens are
 * short-lived and rotate with the refresh token.
 */

export const ACCESS_TOKEN_TTL_S = 60 * 60;
export const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const AUTH_CODE_TTL_MS = 10 * 60 * 1000;

const REFRESH_TOKEN_PREFIX = 'anc_mcr_';
const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2000;

export class OAuthFlowError extends Error {
  constructor(
    readonly code:
      | 'invalid_request'
      | 'invalid_client'
      | 'invalid_grant'
      | 'invalid_scope'
      | 'unsupported_grant_type'
      | 'invalid_redirect_uri'
      | 'invalid_client_metadata'
      | 'access_denied',
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'OAuthFlowError';
  }
}

// ── Origins and metadata ────────────────────────────────────────────────

/**
 * The public origin the app is served from. Behind Railway's edge the
 * request URL carries the container port, so prefer the configured origin.
 */
export function publicOrigin(request?: Request): string {
  const configured = process.env.AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fall through */
    }
  }
  return request ? new URL(request.url).origin : 'http://localhost:3000';
}

export function mcpResourceUrl(origin: string): string {
  return `${origin}/api/mcp`;
}

/** RFC 9728 path-suffixed metadata URL for /api/mcp. */
export function protectedResourceMetadataUrl(origin: string): string {
  return `${origin}/.well-known/oauth-protected-resource/api/mcp`;
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Ancstra',
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...MCP_SCOPES],
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** RFC 7636 S256: BASE64URL(SHA256(verifier)) === challenge. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const computed = createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return safeEqual(computed, challenge);
}

/**
 * Parse a requested scope string. `research` is always granted; `promote`
 * only when asked for. Unknown scopes are an error rather than dropped, so a
 * misconfigured client finds out.
 */
export function parseRequestedScopes(raw: string | null | undefined): McpScope[] {
  const parts = (raw ?? '').split(/\s+/).filter(Boolean);
  for (const p of parts) {
    if (!(MCP_SCOPES as readonly string[]).includes(p)) {
      throw new OAuthFlowError('invalid_scope', `Unknown scope "${p}".`);
    }
  }
  return parts.includes('promote') ? ['research', 'promote'] : ['research'];
}

/**
 * Redirect URIs must be https, or http on a loopback host (Claude Code and
 * local inspectors). No fragments.
 */
export function isAllowedRedirectUri(uri: string): boolean {
  if (uri.length > MAX_URI_LENGTH) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') {
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  }
  return false;
}

// ── Dynamic client registration (RFC 7591) ──────────────────────────────

export interface RegisteredClient {
  id: string;
  clientName: string;
  redirectUris: string[];
}

export async function registerClient(
  db: CentralDatabase,
  body: unknown,
  now = new Date(),
): Promise<RegisteredClient & { createdAt: string }> {
  if (!body || typeof body !== 'object') {
    throw new OAuthFlowError('invalid_client_metadata', 'Expected a JSON object.');
  }
  const meta = body as Record<string, unknown>;
  const redirectUris = meta.redirect_uris;
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    redirectUris.length > MAX_REDIRECT_URIS ||
    !redirectUris.every((u): u is string => typeof u === 'string' && isAllowedRedirectUri(u))
  ) {
    throw new OAuthFlowError(
      'invalid_redirect_uri',
      'redirect_uris must be 1–10 https (or loopback http) URLs.',
    );
  }
  const authMethod = meta.token_endpoint_auth_method ?? 'none';
  if (authMethod !== 'none') {
    throw new OAuthFlowError(
      'invalid_client_metadata',
      'Only public clients are supported (token_endpoint_auth_method "none", with PKCE).',
    );
  }
  const grantTypes = meta.grant_types;
  if (
    grantTypes !== undefined &&
    (!Array.isArray(grantTypes) ||
      !grantTypes.every((g) => g === 'authorization_code' || g === 'refresh_token'))
  ) {
    throw new OAuthFlowError('invalid_client_metadata', 'Unsupported grant_types.');
  }
  const rawName = typeof meta.client_name === 'string' ? meta.client_name.trim() : '';
  const clientName = (rawName || 'MCP client').slice(0, 80);

  const client = {
    id: `anc_client_${randomBytes(16).toString('base64url')}`,
    clientName,
    redirectUris: [...new Set(redirectUris)],
    createdAt: now.toISOString(),
  };
  await db
    .insert(centralSchema.oauthClients)
    .values({
      id: client.id,
      clientName: client.clientName,
      redirectUris: JSON.stringify(client.redirectUris),
      createdAt: client.createdAt,
    })
    .run();
  return client;
}

export async function getClient(
  db: CentralDatabase,
  clientId: string | null | undefined,
): Promise<RegisteredClient | null> {
  if (!clientId) return null;
  const row = await db
    .select()
    .from(centralSchema.oauthClients)
    .where(eq(centralSchema.oauthClients.id, clientId))
    .get();
  if (!row) return null;
  let redirectUris: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.redirectUris);
    if (Array.isArray(parsed)) redirectUris = parsed.filter((u): u is string => typeof u === 'string');
  } catch {
    /* treat as none */
  }
  return { id: row.id, clientName: row.clientName, redirectUris };
}

// ── Authorization request ───────────────────────────────────────────────

export interface AuthorizeRequest {
  client: RegisteredClient;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  scopes: McpScope[];
  resource: string | null;
}

/**
 * Validate the query of /oauth/authorize. Errors about the client or the
 * redirect URI must be shown to the user, never redirected (RFC 6749
 * §4.1.2.1); `redirectable` says which kind this is.
 */
export async function validateAuthorizeRequest(
  db: CentralDatabase,
  params: URLSearchParams,
  origin: string,
): Promise<
  | { ok: true; request: AuthorizeRequest }
  | { ok: false; redirectable: false; message: string }
  | { ok: false; redirectable: true; redirectUri: string; state: string | null; error: string; message: string }
> {
  const client = await getClient(db, params.get('client_id'));
  if (!client) {
    return { ok: false, redirectable: false, message: 'Unknown client. Remove the connector and add it again.' };
  }
  const redirectUri = params.get('redirect_uri') ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : null);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return { ok: false, redirectable: false, message: 'This redirect address is not registered for the client.' };
  }
  const state = params.get('state');
  const fail = (error: string, message: string) =>
    ({ ok: false, redirectable: true, redirectUri, state, error, message }) as const;

  if (params.get('response_type') !== 'code') {
    return fail('unsupported_response_type', 'Only response_type=code is supported.');
  }
  const codeChallenge = params.get('code_challenge');
  if (!codeChallenge || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
    return fail('invalid_request', 'A PKCE code_challenge is required.');
  }
  if (params.get('code_challenge_method') !== 'S256') {
    return fail('invalid_request', 'code_challenge_method must be S256.');
  }
  let scopes: McpScope[];
  try {
    scopes = parseRequestedScopes(params.get('scope'));
  } catch (err) {
    return fail('invalid_scope', err instanceof Error ? err.message : 'Invalid scope.');
  }
  const resource = params.get('resource');
  if (resource && resource.replace(/\/$/, '') !== mcpResourceUrl(origin)) {
    return fail('invalid_target', 'Unknown resource.');
  }
  return { ok: true, request: { client, redirectUri, state, codeChallenge, scopes, resource } };
}

export function redirectWithParams(redirectUri: string, params: Record<string, string | null>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== null) url.searchParams.set(k, v);
  }
  return url.toString();
}

/** Mint a single-use authorization code after the user approved. */
export async function createAuthorizationCode(
  db: CentralDatabase,
  input: {
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    scopes: McpScope[];
    resource: string | null;
  },
  now = new Date(),
): Promise<string> {
  const code = randomBytes(32).toString('base64url');
  await db
    .insert(centralSchema.oauthAuthCodes)
    .values({
      codeHash: sha256Hex(code),
      clientId: input.clientId,
      userId: input.userId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      scopes: JSON.stringify(input.scopes),
      resource: input.resource,
      expiresAt: new Date(now.getTime() + AUTH_CODE_TTL_MS).toISOString(),
      createdAt: now.toISOString(),
    })
    .run();
  // Opportunistic cleanup of stale codes.
  await db
    .delete(centralSchema.oauthAuthCodes)
    .where(lt(centralSchema.oauthAuthCodes.expiresAt, new Date(now.getTime() - AUTH_CODE_TTL_MS).toISOString()))
    .run();
  return code;
}

// ── Token endpoint ──────────────────────────────────────────────────────

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

function mintRefreshToken() {
  const token = REFRESH_TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return { token, hash: hashMcpToken(token) };
}

/** Rows that still hold a usable credential (personal token or OAuth grant). */
export function activeMcpTokenCondition(nowIso: string) {
  return and(
    isNull(centralSchema.mcpTokens.revokedAt),
    or(
      gt(centralSchema.mcpTokens.expiresAt, nowIso),
      gt(centralSchema.mcpTokens.refreshExpiresAt, nowIso),
    ),
  );
}

export async function exchangeAuthorizationCode(
  db: CentralDatabase,
  form: URLSearchParams,
  now = new Date(),
): Promise<TokenResponse> {
  const code = form.get('code');
  const verifier = form.get('code_verifier');
  const clientId = form.get('client_id');
  if (!code || !verifier || !clientId) {
    throw new OAuthFlowError('invalid_request', 'code, code_verifier and client_id are required.');
  }
  const client = await getClient(db, clientId);
  if (!client) throw new OAuthFlowError('invalid_client', 'Unknown client.', 401);

  // Claim the code atomically: a second exchange of the same code fails.
  const nowIso = now.toISOString();
  const claimed = await db
    .update(centralSchema.oauthAuthCodes)
    .set({ usedAt: nowIso })
    .where(
      and(
        eq(centralSchema.oauthAuthCodes.codeHash, sha256Hex(code)),
        isNull(centralSchema.oauthAuthCodes.usedAt),
        gt(centralSchema.oauthAuthCodes.expiresAt, nowIso),
      ),
    )
    .returning()
    .all();
  const row = claimed[0];
  if (!row) throw new OAuthFlowError('invalid_grant', 'The code is invalid, expired or already used.');
  if (row.clientId !== client.id) throw new OAuthFlowError('invalid_grant', 'The code was issued to another client.');
  const redirectUri = form.get('redirect_uri');
  if (redirectUri && redirectUri !== row.redirectUri) {
    throw new OAuthFlowError('invalid_grant', 'redirect_uri does not match the authorization request.');
  }
  if (!verifyPkce(verifier, row.codeChallenge)) {
    throw new OAuthFlowError('invalid_grant', 'PKCE verification failed.');
  }

  const user = await db
    .select({ deletedAt: centralSchema.users.deletedAt })
    .from(centralSchema.users)
    .where(eq(centralSchema.users.id, row.userId))
    .get();
  if (!user || user.deletedAt) throw new OAuthFlowError('invalid_grant', 'The account is no longer active.');

  const active = await db
    .select({ n: sql<number>`count(*)` })
    .from(centralSchema.mcpTokens)
    .where(and(eq(centralSchema.mcpTokens.userId, row.userId), activeMcpTokenCondition(nowIso)))
    .get();
  if ((active?.n ?? 0) >= MAX_ACTIVE_MCP_TOKENS) {
    throw new OAuthFlowError(
      'invalid_grant',
      `This account already has ${MAX_ACTIVE_MCP_TOKENS} active connections. Revoke one in Settings → Labs.`,
    );
  }

  const scopes = parseMcpScopes(row.scopes);
  const access = generateMcpToken();
  const refresh = mintRefreshToken();
  await db
    .insert(centralSchema.mcpTokens)
    .values({
      id: crypto.randomUUID(),
      userId: row.userId,
      name: client.clientName,
      tokenHash: access.hash,
      tokenPrefix: access.displayPrefix,
      scopes: JSON.stringify(scopes),
      expiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_S * 1000).toISOString(),
      createdAt: nowIso,
      oauthClientId: client.id,
      refreshTokenHash: refresh.hash,
      refreshExpiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS).toISOString(),
    })
    .run();

  return {
    access_token: access.token,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refresh.token,
    scope: scopes.join(' '),
  };
}

export async function refreshAccessToken(
  db: CentralDatabase,
  form: URLSearchParams,
  now = new Date(),
): Promise<TokenResponse> {
  const refreshToken = form.get('refresh_token');
  const clientId = form.get('client_id');
  if (!refreshToken || !clientId) {
    throw new OAuthFlowError('invalid_request', 'refresh_token and client_id are required.');
  }
  const nowIso = now.toISOString();
  const row = await db
    .select({
      id: centralSchema.mcpTokens.id,
      scopes: centralSchema.mcpTokens.scopes,
      oauthClientId: centralSchema.mcpTokens.oauthClientId,
      refreshExpiresAt: centralSchema.mcpTokens.refreshExpiresAt,
      revokedAt: centralSchema.mcpTokens.revokedAt,
      userDeletedAt: centralSchema.users.deletedAt,
    })
    .from(centralSchema.mcpTokens)
    .innerJoin(centralSchema.users, eq(centralSchema.users.id, centralSchema.mcpTokens.userId))
    .where(eq(centralSchema.mcpTokens.refreshTokenHash, hashMcpToken(refreshToken)))
    .get();
  if (
    !row ||
    row.revokedAt ||
    row.userDeletedAt ||
    !row.refreshExpiresAt ||
    row.refreshExpiresAt <= nowIso
  ) {
    throw new OAuthFlowError('invalid_grant', 'The refresh token is invalid, expired or revoked.');
  }
  if (row.oauthClientId !== clientId) {
    throw new OAuthFlowError('invalid_grant', 'The refresh token was issued to another client.');
  }

  // A narrower scope may be requested on refresh, never a wider one.
  let scopes = parseMcpScopes(row.scopes);
  const requested = form.get('scope');
  if (requested) {
    const asked = parseRequestedScopes(requested);
    if (asked.some((s) => !scopes.includes(s))) {
      throw new OAuthFlowError('invalid_scope', 'Cannot widen the scope on refresh.');
    }
    scopes = asked;
  }

  // Rotate both tokens. The WHERE on the old refresh hash makes a replayed
  // (already rotated) refresh token fail instead of minting a second pair.
  const access = generateMcpToken();
  const refresh = mintRefreshToken();
  const updated = await db
    .update(centralSchema.mcpTokens)
    .set({
      tokenHash: access.hash,
      tokenPrefix: access.displayPrefix,
      scopes: JSON.stringify(scopes),
      expiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_S * 1000).toISOString(),
      refreshTokenHash: refresh.hash,
    })
    .where(
      and(
        eq(centralSchema.mcpTokens.id, row.id),
        eq(centralSchema.mcpTokens.refreshTokenHash, hashMcpToken(refreshToken)),
        isNull(centralSchema.mcpTokens.revokedAt),
      ),
    )
    .returning({ id: centralSchema.mcpTokens.id })
    .all();
  if (updated.length === 0) {
    throw new OAuthFlowError('invalid_grant', 'The refresh token was already used.');
  }

  return {
    access_token: access.token,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refresh.token,
    scope: scopes.join(' '),
  };
}

/**
 * RFC 7009 revocation for OAuth grants. Accepts the access or the refresh
 * token; revokes the whole grant. Personal tokens are only revoked from
 * Settings → Labs. Always succeeds, so callers learn nothing.
 */
export async function revokeOAuthToken(
  db: CentralDatabase,
  form: URLSearchParams,
  now = new Date(),
): Promise<void> {
  const token = form.get('token');
  const clientId = form.get('client_id');
  if (!token || !clientId) return;
  const hash = hashMcpToken(token);
  await db
    .update(centralSchema.mcpTokens)
    .set({ revokedAt: now.toISOString() })
    .where(
      and(
        eq(centralSchema.mcpTokens.oauthClientId, clientId),
        isNull(centralSchema.mcpTokens.revokedAt),
        or(eq(centralSchema.mcpTokens.tokenHash, hash), eq(centralSchema.mcpTokens.refreshTokenHash, hash)),
      ),
    )
    .run();
}
