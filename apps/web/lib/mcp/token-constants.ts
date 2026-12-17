// Client-safe constants for MCP tokens. Hashing and generation live in
// ./tokens.ts, which uses node:crypto and must stay server-only.

/** Every MCP token carries `research`; `promote` is opt-in per token. */
export const MCP_SCOPES = ['research', 'promote'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const MCP_TOKEN_PREFIX = 'anc_mcp_';

export const MCP_TOKEN_EXPIRY_DAYS = [30, 90, 365] as const;
export type McpTokenExpiryDays = (typeof MCP_TOKEN_EXPIRY_DAYS)[number];

/** Active (unrevoked, unexpired) tokens a single user may hold at once. */
export const MAX_ACTIVE_MCP_TOKENS = 10;
