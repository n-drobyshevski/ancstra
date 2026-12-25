# ADR-020: OAuth for the Claude App Connector

**Status:** Accepted
**Date:** 2026-12-18
**Builds on:** [ADR-019](019-mcp-server-personal-tokens.md)

## Context

ADR-019 exposed `/api/mcp` with personal access tokens sent as a bearer
header. That works in Claude Code, but custom connectors in the Claude app
(web, desktop, mobile) cannot send a fixed header. They follow the MCP
authorization spec: read the `WWW-Authenticate` challenge on a 401, fetch the
protected-resource metadata (RFC 9728), fetch the authorization-server
metadata (RFC 8414), register themselves (RFC 7591), and run an
authorization-code flow with PKCE.

The MCP TypeScript SDK v2 only ships the resource-server half
(`requireBearerAuth`); the bundled authorization server was removed. Ancstra
already has its own sign-in (NextAuth), so it acts as its own authorization
server rather than adding an external identity provider.

## Decision

Ancstra implements a minimal OAuth 2.1 authorization server for MCP clients.

| Endpoint | Purpose |
|---|---|
| `/.well-known/oauth-protected-resource[/api/mcp]` | RFC 9728 metadata; `resource` is `<origin>/api/mcp` |
| `/.well-known/oauth-authorization-server` | RFC 8414 metadata |
| `POST /api/oauth/register` | RFC 7591 dynamic client registration |
| `/oauth/authorize` | Consent page (signs the user in first) |
| `POST /api/oauth/token` | `authorization_code` (PKCE S256) and `refresh_token` grants |
| `POST /api/oauth/revoke` | RFC 7009 revocation |

`/api/mcp` answers 401 with
`WWW-Authenticate: Bearer …, resource_metadata="<origin>/.well-known/oauth-protected-resource/api/mcp"`.
The origin comes from `AUTH_URL` / `NEXT_PUBLIC_APP_URL`, because behind
Railway's edge the request URL carries the container port.

### Rules

- **Public clients only.** `token_endpoint_auth_method` must be `none`; PKCE
  S256 is required. Registration is open, since a registered client gets
  nothing until a user approves it.
- **Redirect URIs** must be https, or http on a loopback host, and match
  exactly. An unknown client or unregistered redirect URI is shown on the
  page, never redirected to.
- **Scopes** are the ADR-019 scopes. `research` is always granted. `promote`
  is granted only when the client asks for it *and* the user ticks "Also
  allow adding people to the tree" on the consent page (off by default).
- **Codes** are single-use, hashed, and valid for 10 minutes. A code is
  claimed atomically, so a replay fails.
- **Grants are `mcp_tokens` rows.** One row per connected app, with
  `oauth_client_id`, `refresh_token_hash` and `refresh_expires_at`. Its
  `token_hash` is an `anc_mcp_` access token valid for 1 hour, so
  `verifyMcpToken` and every per-call check from ADR-019 apply unchanged
  (feature flag, membership, role, living-person masking). Refresh tokens
  (`anc_mcr_`, 90 days) rotate on every use; a replayed refresh token fails.
- Connected apps appear in Settings → Labs with a "Connected app" badge and
  their refresh expiry, count toward the 10 active tokens, and are revoked
  there like personal tokens.
- The consent page requires the `claudeConnector` Labs feature; when it is
  off the page says so instead of issuing a code.

## Consequences

- The Claude app can add Ancstra as a custom connector with only the URL
  `<origin>/api/mcp`. Claude Code can keep using personal tokens, or use the
  same OAuth flow.
- New central tables `oauth_clients` and `oauth_auth_codes`, and three
  nullable columns on `mcp_tokens`, created by `ensureCentralSchema`.
- `api/oauth` and `.well-known` are excluded from the session proxy;
  `/oauth` is a public path that handles sign-in itself.
- Not done: expiring unused registered clients, rate-limiting registration.
