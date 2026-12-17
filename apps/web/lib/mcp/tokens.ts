import { createHash, randomBytes } from 'node:crypto';
import {
  MCP_SCOPES,
  MCP_TOKEN_PREFIX,
  type McpScope,
  type McpTokenExpiryDays,
} from './token-constants';

export * from './token-constants';

/** Characters of the plaintext token kept for display (prefix + 4). */
const DISPLAY_PREFIX_LENGTH = MCP_TOKEN_PREFIX.length + 4;

export function hashMcpToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Mint a new token. The plaintext is returned once and never stored. */
export function generateMcpToken(): { token: string; hash: string; displayPrefix: string } {
  const token = MCP_TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return {
    token,
    hash: hashMcpToken(token),
    displayPrefix: token.slice(0, DISPLAY_PREFIX_LENGTH),
  };
}

/** Cheap shape check before touching the DB. */
export function looksLikeMcpToken(value: string | undefined): value is string {
  return typeof value === 'string'
    && value.startsWith(MCP_TOKEN_PREFIX)
    && /^[A-Za-z0-9_-]{40,80}$/.test(value.slice(MCP_TOKEN_PREFIX.length));
}

/** Parse the stored JSON scope list, dropping anything unknown. */
export function parseMcpScopes(raw: string | null | undefined): McpScope[] {
  if (!raw) return ['research'];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return ['research'];
    const scopes = parsed.filter((s): s is McpScope =>
      typeof s === 'string' && (MCP_SCOPES as readonly string[]).includes(s));
    return scopes.includes('research') ? scopes : ['research', ...scopes];
  } catch {
    return ['research'];
  }
}

export function mcpTokenExpiry(days: McpTokenExpiryDays, from = new Date()): string {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}
