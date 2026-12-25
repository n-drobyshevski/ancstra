// Client-safe constants for MCP tokens. Hashing and generation live in
// ./tokens.ts, which uses node:crypto and must stay server-only.

/**
 * Every MCP token carries `research`; the rest are opt-in per token and off by
 * default. `promote` lets Claude turn a ready factsheet into a person;
 * `tree:edit` (ADR-021) lets it change the tree itself: create trees, import
 * GEDCOM, edit and merge people, undo its own batches. A scope never replaces
 * the user's role in the family.
 */
export const MCP_SCOPES = ['research', 'promote', 'tree:edit'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/** Scope that tree-changing connector tools pass to `openFamily`. */
export const TREE_EDIT_SCOPE = 'tree:edit' satisfies McpScope;

/** Scopes a user can switch on; everything except the always-present `research`. */
export const OPTIONAL_MCP_SCOPES = ['promote', 'tree:edit'] as const;
export type OptionalMcpScope = (typeof OPTIONAL_MCP_SCOPES)[number];

/** `research` plus the chosen optional scopes, deduplicated, in canonical order. */
export function withResearchScope(optional: readonly string[]): McpScope[] {
  return ['research', ...OPTIONAL_MCP_SCOPES.filter((s) => optional.includes(s))];
}

export const MCP_TOKEN_PREFIX = 'anc_mcp_';

export const MCP_TOKEN_EXPIRY_DAYS = [30, 90, 365] as const;
export type McpTokenExpiryDays = (typeof MCP_TOKEN_EXPIRY_DAYS)[number];

/** Active (unrevoked, unexpired) tokens a single user may hold at once. */
export const MAX_ACTIVE_MCP_TOKENS = 10;
