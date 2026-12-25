import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import type { CentralDatabase } from '@ancstra/db';
import { verifyMcpToken } from '@/lib/mcp/auth';
import { MAX_ACTIVE_MCP_TOKENS, generateMcpToken } from '@/lib/mcp/tokens';
import type { McpScope } from '@/lib/mcp/token-constants';

const {
  OAuthFlowError,
  createAuthorizationCode,
  exchangeAuthorizationCode,
  isAllowedRedirectUri,
  parseRequestedScopes,
  refreshAccessToken,
  registerClient,
  revokeOAuthToken,
  validateAuthorizeRequest,
  verifyPkce,
} = await import('@/lib/mcp/oauth');

const NOW = new Date('2026-12-18T12:00:00Z');
const ORIGIN = 'https://ancstra.example';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

let db: TestCentralDb;
const central = () => db as unknown as CentralDatabase;

const VERIFIER = 'a'.repeat(43) + 'bcdefghijk';
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

async function seedUser(id: string, opts: { deleted?: boolean } = {}) {
  await db.insert(centralSchema.users).values({
    id, email: `${id}@example.test`, name: id, deletedAt: opts.deleted ? NOW.toISOString() : null,
  }).run();
}

async function registerClaude() {
  return registerClient(central(), { client_name: 'Claude', redirect_uris: [REDIRECT] }, NOW);
}

function authorizeQuery(clientId: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    state: 'xyz',
    ...extra,
  });
}

async function issueCode(clientId: string, userId: string, scopes: McpScope[] = ['research']) {
  return createAuthorizationCode(central(), {
    clientId, userId, redirectUri: REDIRECT, codeChallenge: CHALLENGE, scopes, resource: null,
  }, NOW);
}

function exchangeForm(clientId: string, code: string, verifier = VERIFIER) {
  return new URLSearchParams({
    grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT,
  });
}

beforeEach(async () => {
  db = createTestCentralDb();
  await seedUser('u1');
});

describe('helpers', () => {
  it('accepts https and loopback redirect URIs only', () => {
    expect(isAllowedRedirectUri(REDIRECT)).toBe(true);
    expect(isAllowedRedirectUri('http://localhost:6274/callback')).toBe(true);
    expect(isAllowedRedirectUri('http://127.0.0.1:9000/cb')).toBe(true);
    expect(isAllowedRedirectUri('http://evil.example/cb')).toBe(false);
    expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isAllowedRedirectUri('https://claude.ai/cb#frag')).toBe(false);
  });

  it('always grants research and promote only when asked', () => {
    expect(parseRequestedScopes(null)).toEqual(['research']);
    expect(parseRequestedScopes('research promote')).toEqual(['research', 'promote']);
    expect(() => parseRequestedScopes('admin')).toThrow(OAuthFlowError);
  });

  it('accepts tree:edit only when asked, in a stable order', () => {
    expect(parseRequestedScopes('research tree:edit')).toEqual(['research', 'tree:edit']);
    expect(parseRequestedScopes('tree:edit promote')).toEqual(['research', 'promote', 'tree:edit']);
    expect(parseRequestedScopes('research promote')).not.toContain('tree:edit');
  });

  it('checks PKCE S256', () => {
    expect(verifyPkce(VERIFIER, CHALLENGE)).toBe(true);
    expect(verifyPkce('b'.repeat(50), CHALLENGE)).toBe(false);
    expect(verifyPkce('short', CHALLENGE)).toBe(false);
  });
});

describe('registerClient', () => {
  it('registers a public client', async () => {
    const client = await registerClaude();
    expect(client.id).toMatch(/^anc_client_/);
    expect(client.redirectUris).toEqual([REDIRECT]);
  });

  it('rejects confidential clients and bad redirect URIs', async () => {
    await expect(
      registerClient(central(), { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' }),
    ).rejects.toThrow(OAuthFlowError);
    await expect(registerClient(central(), { redirect_uris: ['http://evil.example/cb'] })).rejects.toThrow(OAuthFlowError);
    await expect(registerClient(central(), { redirect_uris: [] })).rejects.toThrow(OAuthFlowError);
  });
});

describe('validateAuthorizeRequest', () => {
  it('accepts a well-formed request', async () => {
    const client = await registerClaude();
    const r = await validateAuthorizeRequest(central(), authorizeQuery(client.id, { scope: 'research promote' }), ORIGIN);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.request.scopes).toEqual(['research', 'promote']);
  });

  it('never redirects for an unknown client or unregistered redirect URI', async () => {
    const client = await registerClaude();
    const unknown = await validateAuthorizeRequest(central(), authorizeQuery('nope'), ORIGIN);
    expect(unknown).toMatchObject({ ok: false, redirectable: false });
    const badRedirect = await validateAuthorizeRequest(
      central(), authorizeQuery(client.id, { redirect_uri: 'https://evil.example/cb' }), ORIGIN,
    );
    expect(badRedirect).toMatchObject({ ok: false, redirectable: false });
  });

  it('redirects back with an error when PKCE is missing or the resource is foreign', async () => {
    const client = await registerClaude();
    const q = authorizeQuery(client.id);
    q.delete('code_challenge');
    expect(await validateAuthorizeRequest(central(), q, ORIGIN)).toMatchObject({
      ok: false, redirectable: true, error: 'invalid_request', state: 'xyz',
    });
    expect(
      await validateAuthorizeRequest(central(), authorizeQuery(client.id, { resource: 'https://other.example/mcp' }), ORIGIN),
    ).toMatchObject({ ok: false, redirectable: true, error: 'invalid_target' });
    expect(
      (await validateAuthorizeRequest(central(), authorizeQuery(client.id, { resource: `${ORIGIN}/api/mcp` }), ORIGIN)).ok,
    ).toBe(true);
  });
});

describe('authorization code exchange', () => {
  it('issues tokens that /api/mcp accepts', async () => {
    const client = await registerClaude();
    const code = await issueCode(client.id, 'u1');
    const tokens = await exchangeAuthorizationCode(central(), exchangeForm(client.id, code), NOW);

    expect(tokens.token_type).toBe('Bearer');
    expect(tokens.scope).toBe('research');
    expect(tokens.refresh_token).toMatch(/^anc_mcr_/);
    const info = await verifyMcpToken(central(), tokens.access_token, NOW);
    expect(info?.extra?.userId).toBe('u1');
    expect(info?.scopes).toEqual(['research']);

    const row = await db.select().from(centralSchema.mcpTokens).get();
    expect(row?.name).toBe('Claude');
    expect(row?.oauthClientId).toBe(client.id);
  });

  it('rejects a reused code, a wrong verifier and another client', async () => {
    const client = await registerClaude();
    const other = await registerClient(central(), { client_name: 'Other', redirect_uris: [REDIRECT] }, NOW);

    const code = await issueCode(client.id, 'u1');
    await exchangeAuthorizationCode(central(), exchangeForm(client.id, code), NOW);
    await expect(exchangeAuthorizationCode(central(), exchangeForm(client.id, code), NOW)).rejects.toMatchObject({ code: 'invalid_grant' });

    const code2 = await issueCode(client.id, 'u1');
    await expect(
      exchangeAuthorizationCode(central(), exchangeForm(client.id, code2, 'z'.repeat(50)), NOW),
    ).rejects.toMatchObject({ code: 'invalid_grant' });

    const code3 = await issueCode(client.id, 'u1');
    await expect(exchangeAuthorizationCode(central(), exchangeForm(other.id, code3), NOW)).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('rejects an expired code', async () => {
    const client = await registerClaude();
    const code = await issueCode(client.id, 'u1');
    const later = new Date(NOW.getTime() + 11 * 60 * 1000);
    await expect(exchangeAuthorizationCode(central(), exchangeForm(client.id, code), later)).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('refuses when the account already has the maximum active tokens', async () => {
    const client = await registerClaude();
    for (let i = 0; i < MAX_ACTIVE_MCP_TOKENS; i++) {
      const { hash, displayPrefix } = generateMcpToken();
      await db.insert(centralSchema.mcpTokens).values({
        id: `pat-${i}`, userId: 'u1', name: 'pat', tokenHash: hash, tokenPrefix: displayPrefix,
        expiresAt: new Date(NOW.getTime() + 86_400_000).toISOString(), createdAt: NOW.toISOString(),
      }).run();
    }
    const code = await issueCode(client.id, 'u1');
    await expect(exchangeAuthorizationCode(central(), exchangeForm(client.id, code), NOW)).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('refuses a soft-deleted account', async () => {
    await seedUser('gone', { deleted: true });
    const client = await registerClaude();
    const code = await issueCode(client.id, 'gone');
    await expect(exchangeAuthorizationCode(central(), exchangeForm(client.id, code), NOW)).rejects.toMatchObject({ code: 'invalid_grant' });
  });
});

describe('refresh and revoke', () => {
  async function connected(scopes: McpScope[] = ['research']) {
    const client = await registerClaude();
    const code = await issueCode(client.id, 'u1', scopes);
    const tokens = await exchangeAuthorizationCode(central(), exchangeForm(client.id, code), NOW);
    return { client, tokens };
  }

  it('rotates both tokens and invalidates the old ones', async () => {
    const { client, tokens } = await connected();
    const later = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    const form = new URLSearchParams({ grant_type: 'refresh_token', client_id: client.id, refresh_token: tokens.refresh_token });
    const next = await refreshAccessToken(central(), form, later);

    expect(next.access_token).not.toBe(tokens.access_token);
    expect(await verifyMcpToken(central(), next.access_token, later)).toBeDefined();
    expect(await verifyMcpToken(central(), tokens.access_token, later)).toBeUndefined();
    // Replaying the rotated refresh token fails.
    await expect(refreshAccessToken(central(), form, later)).rejects.toMatchObject({ code: 'invalid_grant' });
    // Still one row per grant.
    expect(await db.select().from(centralSchema.mcpTokens).all()).toHaveLength(1);
  });

  it('can narrow but not widen the scope', async () => {
    const { client, tokens } = await connected(['research', 'promote']);
    const narrowed = await refreshAccessToken(central(), new URLSearchParams({
      client_id: client.id, refresh_token: tokens.refresh_token, scope: 'research',
    }), NOW);
    expect(narrowed.scope).toBe('research');
    await expect(refreshAccessToken(central(), new URLSearchParams({
      client_id: client.id, refresh_token: narrowed.refresh_token, scope: 'research promote',
    }), NOW)).rejects.toMatchObject({ code: 'invalid_scope' });
  });

  it('keeps the original scopes on refresh and never adds tree:edit', async () => {
    const { client, tokens } = await connected(['research', 'promote']);
    const next = await refreshAccessToken(central(), new URLSearchParams({
      client_id: client.id, refresh_token: tokens.refresh_token,
    }), NOW);
    expect(next.scope).toBe('research promote');
    await expect(refreshAccessToken(central(), new URLSearchParams({
      client_id: client.id, refresh_token: next.refresh_token, scope: 'research tree:edit',
    }), NOW)).rejects.toMatchObject({ code: 'invalid_scope' });
    const row = await db.select().from(centralSchema.mcpTokens).get();
    expect(JSON.parse(row!.scopes)).toEqual(['research', 'promote']);
  });

  it('keeps tree:edit across refresh when it was granted', async () => {
    const { client, tokens } = await connected(['research', 'tree:edit']);
    const next = await refreshAccessToken(central(), new URLSearchParams({
      client_id: client.id, refresh_token: tokens.refresh_token,
    }), NOW);
    expect(next.scope).toBe('research tree:edit');
  });

  it('stops working after revocation from Labs or RFC 7009', async () => {
    const { client, tokens } = await connected();
    await revokeOAuthToken(central(), new URLSearchParams({ client_id: client.id, token: tokens.refresh_token }), NOW);
    expect(await verifyMcpToken(central(), tokens.access_token, NOW)).toBeUndefined();
    await expect(refreshAccessToken(central(), new URLSearchParams({
      client_id: client.id, refresh_token: tokens.refresh_token,
    }), NOW)).rejects.toMatchObject({ code: 'invalid_grant' });

    const row = await db.select().from(centralSchema.mcpTokens).where(eq(centralSchema.mcpTokens.oauthClientId, client.id)).get();
    expect(row?.revokedAt).not.toBeNull();
  });
});
