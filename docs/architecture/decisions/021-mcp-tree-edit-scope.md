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
- accept a proposed relationship (`accept_relationship`);
- add a photo to a person from an image link (`add_photo`);
- arrange, reorder, move and colour the cards on the canvas (`update_tree_layout`);
- set and remove pins on the family map, and outline areas (`set_map_pins`,
  `save_map_area`, `delete_map_area`; ADR-025);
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

## Tools shipped under this scope

### create_family

Needs the scope and the claudeConnector flag; no family role (any signed-in
user can create a family in the app). Calls the same `createFamily` as the
tRPC `family.create`. Refuses a name the user already has (case-insensitive,
trimmed) and returns that family's id. If the database was provisioned but a
later step fails, `createFamily` deletes the half-made registry row and, for a
local database, the file; for Turso there is no delete call in the codebase, so
it logs `[create_family] orphaned database <name> <url>` for manual cleanup.

### Change batches and `undo_batch`

`change_batches` / `change_batch_items` (family database) record one row per
table row a tree-changing call wrote: `gedcom_import` (UI and connector) and
`promotion` (connector `promote_factsheet`, modes create and cluster). Items
hold the row id and, for rows the batch updated or an undo removed, the full
prior row as JSON. `undo_batch` (needs `tree:edit`, owner or admin: the roles
that hold `gedcom:import` and `person:delete`; only batches made through the
connector, i.e. with a token id) soft-deletes the batch's persons through the
shared `deletePersons` code and its families via `deleted_at`, hard-deleting
only the batch's own `children` rows. Before touching anything it writes the
prior state of every person, family and child link into a new `undo` batch, so
nothing is lost. It refuses, changing nothing, when a row the batch created was
edited or removed afterwards, or when any row outside the batch refers to one it
created (the list is `BATCH_REFERENCES`, checked against the schema by a test).
Edits are detected through `version` and `updated_at`; a change made directly in
SQL that touches neither is not detected. There is no force mode.

### import_gedcom

`preview` writes nothing and returns counts, warnings (including "N source
records are not imported"), probable duplicates (the factsheet matcher, living
people as ids only) and `hash` = sha-256 of family id + normalised text (no BOM,
LF line endings). `commit` needs that hash; another text or family is refused;
a tree that has people needs `allow_non_empty`. An optional `idempotency_key`
replays the first result. Relationships are `confirmed`, as in the app. People
added to a tree that already has some are marked unconfirmed (ADR-024).

### update_person

Edits one person (given name with patronymic, surname, sex, birth and death
date and place, notes, living flag) through the same `applyPersonUpdate` as
`PUT /api/persons/[id]`; the version lock is `UPDATE … WHERE version = ?`
inside the write transaction. `version` (from `get_person`) is required; a stale
one returns the current version and values (id and version only for a living
person). Needs `reason` and `source_id` (a research item: a `sources` row and a
person citation are created as the UI does) or `user_supplied: true`. A living
person is refused unless `user_named_person: true`; the answer is an id only.
One `person_update` batch records the prior person, name and event rows;
`undo_batch` restores them (raising `version`, never resetting it), deletes the
rows the update created (their rows go into the undo batch first) and refuses
after any later edit.

### merge_people

`preview` returns both people's fields side by side, the differing ones, the
rows that move or are dropped as duplicates per table, blockers and a `hash`
(sha-256 over family, both ids and versions and the preview). `commit` needs the
hash and a decision `{field, keep|merge}` for each differing field (a field only
the merged person has is filled in without one). Refused: same person,
ancestor/descendant (closure table and direct family links, also when it would
create a cycle), partners of each other, deleted people. Needs `person:edit` and
`person:delete` (there is no merge permission), so owner and admin. Every
reference to the merged person is repointed or de-duplicated per the table in
`lib/persons/merge-people.ts` (a test fails when a table that refers to
`persons` is not in it); the merged person is soft-deleted. One `merge` batch
stores every changed row and every dropped duplicate; `undo_batch` puts the
persons back exactly, re-inserts dropped rows from `before_json` and restores
repointed rows, refusing after any later change. Living people: a preview shows
field names only unless `user_named_person: true`, which a commit also needs.

### accept_relationship

Does what "Add to tree" in the inbox does, for one proposal and through the same
`acceptRelationshipProposal`: links the two people and closes the proposal. The
decision stays with the user: the tool is for when they say in the conversation
which proposals to add, and it stores their request as `reason`. Needs
`family:create`, like the inbox, so an editor. There is no hash: the proposal is
one link that the user has seen, and undo takes it back.

A link can bring others with it: a new sibling gets the parents of the other
one. `newParents` lists every parent somebody got. When one of these people, or
one of the two, may be living, the call is refused and nothing changes; the
inbox still accepts such a link. Nobody's `unconfirmed` mark changes (ADR-024).

One `relationship` batch records what differs in the families around the two
people: families and child links as they were, and justifications that went with
a moved child link. `undo_batch` restores them and opens the proposal again. It
refuses when one of these families was edited, or somebody or an event was added
to it, since.

### add_photo

Downloads one image from `image_url` and stores our own re-encoded copy, as an
upload does. Needs `media:upload`, a `reason`, and `source_id` or
`user_supplied: true`; living people follow the `update_person` rule. The same
picture is refused for a person who already has it, which also makes a repeated
call harmless.

The server fetches an address someone else chose, and it runs on a private
network beside other services, so `lib/photos/fetch-image.ts` connects only to
public addresses. The check is on the address the socket is about to use
(a `lookup` hook), so a name that resolves differently a second time does not
get past it, and it is repeated for each of at most 5 redirects. Limits: 20 MB,
15 seconds in total. Errors never say what a name resolved to.

One `photo_add` batch records the photo. `undo_batch` (also needs
`media:delete`) deletes it, and refuses when it was captioned, chosen as the
main photo or moved to another person since. The undo batch keeps the `media`
row but not the image; the link is in the summary of the undone batch.

### Arranging and colouring the tree

`update_tree_layout` changes the layout the whole family sees. It names people,
not pixels, where it can: auto layout in rows or as a fan, a left-to-right
order (with whole branches if wanted), a move to a place or by a distance, and
a colour from the palette of the tree groups. `get_tree_layout` reads the same
places the canvas shows, including people the layout does not know yet.

There is no preview: people and relationships stay as they are, and one
`layout` batch per call takes everything back. The batch keeps the old and new
value of each card it changed. `undo_batch` restores the cards that still have
the new value and leaves those someone moved or recoloured since, so it never
refuses because people kept working. It asks for `person:edit`, as moving cards
in the app does; every other kind of batch still needs an owner or admin.

### Import limits

Per file: **1 MiB of text and 3000 people.** Measured on invented files
(two-generation couples with two children, local file database, Node, one
process; the commit time is the write transaction plus the closure and summary
rebuild):

| people | bytes | write tx (stmts) | rebuild (stmts) | write + rebuild | undo (stmts) |
|-------:|------:|-----------------:|----------------:|----------------:|-------------:|
| 500 | 65 KB | 0.16 s (10) | 0.05 s (9) | 0.2 s | 0.08 s (76) |
| 2000 | 266 KB | 0.41 s (26) | 0.39 s (9) | 0.8 s | 0.5 s (77) |
| 5000 | 668 KB | 1.2 s (65) | 2.4 s (9) | 3.6 s | 1.5 s (83) |
| 10000 | 1.3 MB | 2.2 s (126) | 9.9 s (10) | 12 s | 7.3 s (91) |

Parsing is 0.02–0.2 s. Rebuild and undo grow faster than linearly (summary SQL
without an index on the partner columns). Production Turso over HTTP adds one
round trip per statement; I could not measure it here. A 3000-person commit is
about 45 statements plus the tool's own bookkeeping (about 15), so about 60
round trips: 6 s at 100 ms each, 18 s at 300 ms, plus roughly 2 s of server work
— at least 3× inside the 60 s `maxDuration` up to about 300 ms per round trip.
5000 people would have been 6 s of work and ~100 round trips: 3× only up to
about 130 ms, too tight. The one-statement-per-path closure rebuild was the real
hazard (10 000 statements for 10 000 people); `rebuildClosureTable` now writes
paths in batches of 5000, which also speeds up the in-app import.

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
