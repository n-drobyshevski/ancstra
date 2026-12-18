# ADR-019: MCP Server with Personal Access Tokens

**Status:** Accepted
**Date:** 2026-12-17

## Context

We want to ask Claude to research ancestors with its own web search and write
what it finds into Ancstra. Until now Ancstra exposed nothing to outside
clients: auth was NextAuth JWT cookies plus headers that `proxy.ts` injects.
There were no API tokens.

Claude clients connect to remote tools through MCP (Model Context Protocol)
over streamable HTTP. Claude Code accepts a bearer token in a header. The
claude.ai web and mobile custom connectors need OAuth 2.1 with dynamic client
registration.

## Decision

Ancstra exposes a stateless MCP endpoint at `/api/mcp`
(`apps/web/app/api/mcp/route.ts`). It is built on `@modelcontextprotocol/server`
directly. We tried `mcp-handler` and dropped it, because it adds a global
`Request.auth` type that breaks the NextAuth request type in `proxy.ts`.

### Auth

- Personal access tokens: `anc_mcp_` followed by 32 random bytes in base64url.
  Only the SHA-256 hash is stored, in central `mcp_tokens`. The plaintext is
  shown once.
- Each token belongs to one user and covers all of that user's families. Every
  tool takes a `family` argument (id or exact name). It may be omitted only
  when the user has a single family.
- On every call we re-read the role from `family_members` and check it with
  `requirePermission`. Revoking membership takes effect immediately.
- Tokens expire after 30, 90 or 365 days. A user can have at most 10 active
  tokens. We update `last_used_at` at most once every 5 minutes.
- The feature sits behind the experimental key `claudeConnector`. It needs the
  platform policy, the user's master switch and the per-feature setting.
  Tokens are managed in Settings → Labs.
- `proxy.ts` excludes `api/mcp` from its matcher, so cookie auth does not
  reject bearer requests.

### What Claude may do

Claude runs its own web search. Ancstra gives it read access to the tree and
write access to the research layer:

| Tool | Permission | Scope |
|---|---|---|
| `list_families`, `search_people`, `get_person`, `find_research_gaps` | `tree:view` | `research` |
| `search_record_archives`, `list_research`, `get_research_links`, `get_factsheet`, `start_thread`, `save_source`, `add_facts`, `build_factsheet`, `link_factsheets`, `propose_relationship` | `ai:research` | `research` |
| `promote_factsheet` | `ai:research` + `person:create` | `promote` |

These rules are enforced in code:

- `save_source` requires an http(s) URL and a verbatim excerpt. A repeated URL
  returns the existing item.
- `add_facts` requires an existing `source_id`, so no fact exists without a
  source. Facts are written with `provenance = 'derived'` and
  `extraction_method = 'ai_extracted'`.
- `promote_factsheet` exists only for tokens created with "allow promoting into
  the tree", which is off by default. It also requires:
  - status `ready` and `isFactsheetPromotable`;
  - a written reason;
  - for `create` mode, no duplicate match scoring 0.95 or higher.
  Every promotion goes to the activity feed with `via: 'mcp'` and the token id.
- Living people are returned as ids only, with names masked. This follows the
  same living-person rule as the rest of the app.

Research writes become thread events when a `thread_id` is given. Only
promotions go to the activity feed.

## Consequences

- With a research-only token, Claude's discoveries stay in the research layer
  until a human promotes them. With a promote-scoped token, Claude can add
  persons through the same promotion pipeline the UI uses.
- Web searches run on the user's Claude plan, so the family AI budget is not
  charged.
- `research_facts.person_id` was `NOT NULL` in the provisioning DDL but
  nullable in the Drizzle schema. Facts from a source that are not yet tied to
  a person failed on every provisioned DB. The DDL is fixed, and
  `ensureFamilySchema` rebuilds the table on existing DBs.
- Not done yet: OAuth 2.1 with dynamic client registration for claude.ai web
  and mobile connectors. It can reuse the same tools, swapping only the token
  verifier.
