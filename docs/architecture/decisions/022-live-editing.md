# ADR-022: Live Editing over Server-Sent Events

**Status:** Accepted, behind the `liveEditing` experimental feature
**Date:** 2026-12-25

## Context

Several people can work on the same tree, but each saw the others' changes only
after a reload. We want changes to people, relationships, groups and shared
layouts to appear in open browsers within about a second, including changes
made through the Claude connector.

`ancstra-web` runs on Railway as one long-lived process, and tree edits from
the app and the connector go through it.

## Decision

### Messages say what changed, not how

`GET /api/live` is a server-sent event stream per open tree page. A message
names only a kind of change: `tree`, `layout` (with its id), `layouts` or
`groups`. The browser then loads the data the way it always does, so
permissions and the living-person filter apply without a second copy of those
rules.

The stream needs `tree:view` and the feature. It ends after 4 to 5 minutes and
the browser reconnects, which checks access again.

### Every write announces itself through one helper

`apps/web/lib/live/changed.ts` expires the cache tags and publishes the change
in the same call. Nothing else may expire those tags.
`__tests__/live/writes-are-announced.test.ts` enforces both. A write that skips
the helper would be invisible to others until they reload.

Messages go out in `after()`, once the response is done and the tags have
expired. A browser that loads right after a message therefore gets the new
data.

### An in-memory bus, for one replica

`lib/live/bus.ts` passes changes between requests in memory. **With a second
`ancstra-web` replica, people on different replicas would not see each other's
changes** until `publish` goes through a shared channel such as Redis. The same
holds for anything that writes to a family database from another process.

### Cursors, so a gap never hides a change

Each change has a cursor (process id and count). The page records the cursor
before it reads its data, and the browser sends the last one it saw when it
reconnects. If the server's cursor differs, the browser loads everything once.
That covers deploys, sleeping laptops and dropped connections. While shutting
down, the server refuses new streams, or a browser would return to the old
process and stay there.

### What the browser does with a change

- **Tree:** `router.refresh()`, one at a time. The tab that made the change
  marks its requests with `x-live-client` and doesn't load twice.
- **Layout:** loads the layout once its own moves are saved, then glides the
  cards that differ. A card being dragged or not yet saved is left alone.
  Viewers keep cards they moved on their own screen.
- **New people:** only the tab that created a person saves the place of their
  card. Other canvases place it for themselves until that arrives.
- **Hidden tabs** wait until they are visible. **Phones** ignore layouts, since
  they lay the tree out themselves.

## Consequences

- No new service and no new table.
- Only the tree page is live. Other pages show changes on the next load.
- If two people move the same card, the last move wins. Edits to the same field
  are caught when saving (`base` in `PUT /api/persons/[id]`).
- A person added through the connector has no saved place until someone moves
  the card or arranges the layout.
- Each open tree page holds one connection.

## Alternatives

- **WebSockets:** two-way, but Next.js route handlers can't upgrade a
  connection, so they would need a separate server. Presence and live drags can
  send through ordinary requests.
- **Polling:** simpler, but it either loads the server or feels slow.
- **CRDTs (Yjs and similar):** help when two people type in the same long text.
  Tree edits are short fields, where a conflict message is clearer.
