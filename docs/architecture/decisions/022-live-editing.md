# ADR-022: Live Editing over Server-Sent Events

**Status:** Accepted. A setting of the family since 2026-12-26; before that an
experimental feature of each user
**Date:** 2026-12-25

## Context

Several people can work on the same tree, but each saw the others' changes only
after a reload. We want changes to people, their photos, relationships, groups
and shared layouts to appear in open browsers within about a second, including changes
made through the Claude connector.

`ancstra-web` runs on Railway as one long-lived process, and tree edits from
the app and the connector go through it.

## Decision

### Messages say what changed, not how

`GET /api/live` is a server-sent event stream per open tree page. A message
names only a kind of change: `tree`, `layout` (with its id), `layouts`, `groups`
or `photos`. The browser then loads the data the way it always does, so
permissions and the living-person filter apply without a second copy of those
rules.

The stream needs `tree:view` and live editing to be on for the family. It ends after 4 to 5 minutes and
the browser reconnects, which checks access again.

### The family's owner or an admin turns it on, for everyone

`family_registry.live_editing`, switched in Settings → Members
(`family.setLiveEditing`, needs `members:manage`). It was a personal switch in
Labs, which suits a tool one person uses. Here it meant that two people saw each
other only if both had found the switch, and it was hidden until they turned on
experimental features.

- New families start with it off. Existing ones got what their owner had.
- Turning it off ends the family's open streams, and reconnecting is refused.
  Pages opened before it was turned on need a reload.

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
- **First layout:** the first visit to an unarranged tree saves one. The server
  creates it only if there is none (`onlyFirst`), so people who arrive together
  share it. Tabs already open switch to it.
- **Card colours** are part of the layout too (`colors`, by person id), so
  everyone sees them. A colour someone chose beats the automatic colouring.
- **Hidden tabs** wait until they are visible. **Phones** take only the card
  colours from a layout, since they lay the tree out themselves.

### Presence informs, it doesn't lock

The same stream carries `people`: who else has the tree open, which person each
of them has selected and which field they are editing. A tab reports its own
position with `POST /api/live/presence`, and only for a stream it has open
under the same user.

- It is kept in memory next to the bus (`lib/live/presence.ts`) and never
  stored. After a restart each tab reports its position again.
- A tab that disconnects stays for 5 seconds, so the regular reconnect doesn't
  make people flicker. Someone who leaves disappears after that.
- Only ids are sent. The browser takes a person's name from the tree it has
  loaded, so the living-person filter applies here too.
- With live editing on, every member with the tree open is visible to the
  others. The text next to the switch says so. The same account in two windows
  counts as one person and doesn't see itself.
- Two people can still edit the same field. The marker warns them, and saving
  catches the conflict.
- Marks on cards carry `data-no-export`, which image export skips.

### Motion: pointers, drags and views

A tab also reports what its canvas shows: the pointer, the visible part, and
cards being dragged. Others see it as `motion` messages on the same stream.

- **Always the whole state.** A message replaces the one before, so any of them
  can be skipped. A tab sends at most one every 80 ms and one at a time. The
  stream keeps only the latest per tab for a browser that reads slowly. Browsers
  smooth over the steps.
- **Nothing is sent while nobody else is here.**
- **A ticket instead of a session.** `POST /api/live/motion` runs without the
  proxy, which reads the central database twice per request. `hello` hands out a
  random ticket that works only while that stream is open, so access is
  rechecked at least every 5 minutes, as for the stream itself. Sentry leaves
  the route out of traces and breadcrumbs.
- **Coordinates belong to a layout.** Pointers, drags and views show only to
  people with the same layout open. Phones take no part.
- **A drag is a preview.** The drop is saved as before. Until the saved layout
  has it, `lib/live/held-cards.ts` keeps other saves from pulling the card back.
  If no save arrives, the card returns to its place. The server drops drags of
  members who can't edit. More than 50 cards at once show only when dropped.
- **Following** fits everything the other person sees into this window. A
  follower sends no view of their own, or two people following each other would
  zoom each other out forever. Following a follower leads to the person in
  front. Moving the view, dragging a card or pressing Escape ends it.

### Streams close their connection

Responses have `Connection: close`. Without it, a server that was shutting down
waited 3 seconds or more for ended streams' connections to be used again.

## Consequences

- No new service and no new table, one column.
- Only the tree page is live. Other pages show changes on the next load.
- If two people move the same card, the last move wins. Edits to the same field
  are caught when saving (`base` in `PUT /api/persons/[id]`).
- A person added through the connector has no saved place until someone moves
  the card or arranges the layout.
- Each open tree page holds one connection.

## Alternatives

- **WebSockets:** two-way, but Next.js route handlers can't upgrade a
  connection, so they would need a separate server. Presence and motion send through
  ordinary requests, which is enough at a dozen a second.
- **Polling:** simpler, but it either loads the server or feels slow.
- **CRDTs (Yjs and similar):** help when two people type in the same long text.
  Tree edits are short fields, where a conflict message is clearer.
