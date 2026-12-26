# ADR-024: Unconfirmed People

**Status:** Accepted
**Date:** 2026-12-26

## Context

People get into a tree before anyone has shown that they belong to the family:
namesakes from a revision list, a possible brother, a family from the right
village. In one tree they were three quarters of all people. They crowded the
canvas and made up most of the research gaps. A tree group could frame them but
not hide them.

## Decision

### The mark sits on the person

`persons.unconfirmed` (0 or 1) says that nobody has shown yet that the person
belongs to the family. It is separate from `validation_status`, which is about
one relationship, and from draft factsheets, which are not in the tree at all.

On the first start with the column, members of a manual tree group named like
"Не подтверждено" or "Unconfirmed" get the mark. This runs once per database.
The group stays, and joining it later doesn't mark anyone.

### Whether the tree shows someone depends on their links

An unconfirmed person is **linked** when a chain of partners, parents, children
or siblings leads to someone confirmed. Pending proposals don't count. The rule
is in `packages/shared/src/unconfirmed.ts` and used by the browser and the
server.

- **Linked:** on the tree, with a dashed outline.
- **Unlinked:** hidden on the tree and in the list until someone turns on
  "unconfirmed" in the toolbar (`?unconfirmed=true`). A search by name, a link
  to the person and a lineage filter still find them.

If nobody in the tree is confirmed, nobody is hidden.

Hidden people keep their saved positions. Auto Layout places unlinked people
below everyone else, so hiding them leaves no gaps.

### Gaps and totals are about the family

Research gaps, the quality score, the dashboard totals and the in-app
assistant's summary leave out everyone unconfirmed, linked or not. Asking for the
gaps of one unconfirmed person still works. The People page, exports and backups
keep everyone.

### How the mark changes

- **Unconfirmed tab** (`?chart=unconfirmed`): lists them by separate family,
  with Link, Confirm and Remove. Linking puts someone on the tree and doesn't
  confirm them.
  `?chart=unconfirmed-graph` draws the unlinked ones as a tree instead. It is
  the same canvas and the same saved layout as the Tree tab with everyone else
  hidden, so a card moved here is moved there too. Auto Layout moves only the
  unlinked people in it, and nobody can be added without a relative: a new
  person is confirmed and would not show up.
- **Card menu on the tree, and the details panel.**
- **A new relative** of an unconfirmed person is unconfirmed too. Otherwise
  adding a father to a hidden family would bring all of it onto the tree.
- **A merge** keeps the mark only when both people had it.
- **`promote_factsheet`** marks new people who aren't related to anyone
  confirmed and lists them in `unconfirmedPersonIds`. The first people of a tree
  are not marked. Promotion in the app doesn't mark anyone: a person is looking
  at what they add.
- **`update_person`** sets or clears it, with a reason, and can be undone.

## Consequences

- Dashboard totals can be lower than the number of rows on the People page.
- GEDCOM has no field for the mark, so an export and import confirms everyone.
