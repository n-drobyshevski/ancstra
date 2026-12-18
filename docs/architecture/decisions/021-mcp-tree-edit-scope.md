# ADR-021: `tree:edit` Scope for the Claude Connector

**Status:** Accepted
**Date:** 2026-12-18
**Builds on:** [ADR-019](019-mcp-server-personal-tokens.md), [ADR-020](020-mcp-oauth-connector.md)

## Context

Until now the connector could only write to the research layer. The one
exception is `promote_factsheet`, gated by the `promote` scope: it turns a
reviewed factsheet into a person.

Users now want Claude to work on the tree itself: create a family tree, import
a GEDCOM file, create a family group, fix a person's details, merge duplicates,
and take back a batch it got wrong. These tools change data people rely on, so
they need explicit consent that is separate from research and from promotion.

## Decision

Add a third token scope, `tree:edit`. Scopes are now `research` (always),
`promote` and `tree:edit` (both opt-in).

### What `tree:edit` allows

Only connector tools that call `openFamily(..., 'tree:edit')` can use it:

- create a tree and create a family group;
- import a GEDCOM file;
- edit a person (`update_person`);
- merge two people (`merge_people`);
- undo a change batch made by the same connector (`undo_batch`).

Registering these tools is done in later changes; this ADR only introduces the
scope and its enforcement.

### Conditions

- **Role first.** A scope never replaces the family role. `openFamily` checks
  the scope, then the user's current role in that family for the tool's
  permission. A viewer with a `tree:edit` token is still refused a write.
  Removing someone from a family or lowering their role takes effect
  immediately.
- **Preview, then commit.** Import and merge return a preview with a hash of
  what will change. The commit call must send that hash, so Claude cannot
  commit something the user did not see.
- **Version check.** `update_person` sends the version it read; a stale version
  is refused instead of overwriting a newer edit.
- **Change batches.** Each tree-changing call records one batch of changes.
  `undo_batch` reverts only batches created by the connector, never a person's
  own edits.
- **Activity log.** Every change is written to the activity feed with
  `via: 'mcp'` and the token id.
- Living-person rules still apply to what is returned.

### Defaults and upgrades

- Off by default everywhere: the Labs token form, the OAuth consent page, and
  the tRPC `mcpTokens.create` input.
- Existing tokens and OAuth grants keep their stored scopes and do not gain
  `tree:edit`. Refresh-token rotation re-saves the grant's own scopes; a refresh
  may narrow the scope but never widen it, so it cannot add `tree:edit`.
- To get it, a user creates a new token with the box ticked, or reconnects the
  Claude app and ticks "Also allow editing the tree" on the consent page.
- A call without the scope fails with a message telling the user to reconnect
  or create a token with tree editing.

### Interfaces

- `mcpTokens.create` takes `scopes: ('promote' | 'tree:edit')[]`. The old
  `allowPromote: boolean` still works and is merged into `scopes`.
- The consent page shows one unchecked checkbox per optional scope the client
  asked for. The server re-validates the request, so a scope the client did not
  request cannot be granted.

## Alternatives considered

- **Widen `promote`.** Rejected. Users granted `promote` to let Claude add
  people from reviewed research. Silently letting the same tokens rewrite,
  merge and import would change what they agreed to.
- **No new scope; rely on the role.** Rejected. Role says what a person may do,
  not what they want an AI client holding a long-lived token to do. An editor
  who is happy for Claude to research would get tree-writing for free.

## Consequences

- Research-only and promote-only tokens cannot change the tree beyond
  promotion. Tree edits are an explicit, visible grant, shown as a badge in the
  token list.
- Users who want edits must create a new token or reconnect once.
- Every tree-changing tool needs the scope and role check, previews, versions,
  batches and logging described above; tools that skip them should not ship.

## How to revoke

- Token: Settings → Labs → Claude connector tokens → Revoke.
- Claude app: remove or disconnect the connector in Claude, or revoke its
  grant in the same Labs list (it appears as a connected app). The access token
  stops working immediately and the refresh token is dead.
- Changes already made can be undone with `undo_batch` while the batches are
  available, or reviewed in Activity.
