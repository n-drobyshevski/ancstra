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

### A group called "Unconfirmed" says the same as the mark

Before the mark, people were kept in a manual tree group named like
"Не подтверждено" or "Unconfirmed". Such a group still works:

- **Joining it marks someone**, in the app and through the connector. So does
  creating it with people in it, or giving a group that name.
- **Confirming someone takes them out of it**, and marking someone puts them in
  if the tree has one. A merge or an undo keeps the two in step as well.
- Taking someone out of the group, or deleting it, confirms nobody.
- People marked automatically (promotion, import, a new relative) don't join: a
  group row would keep their batch from being undone.

A one-time pass marks its members (`unconfirmed_from_groups_version`). Version 1
ran when the column was added. Until version 2, joining the group marked nobody
and a merge could take the mark off someone who stayed in the group. They then
counted as confirmed, were missing from the Unconfirmed tab, and kept their
whole family on the tree. Version 2 runs the same pass once more. It also marks
anyone who was confirmed on purpose and left in the group.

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
  with Link, Confirm, Not ours and Remove. Linking puts someone on the tree and doesn't
  confirm them.
  `?chart=unconfirmed-graph` draws the unlinked ones as a tree instead. It is
  the same canvas and the same saved layout as the Tree tab with everyone else
  hidden, so a card moved here is moved there too. Auto Layout moves only the
  unlinked people in it, and nobody can be added without a relative: a new
  person is confirmed and would not show up.
- **In the app:** the switch "Unconfirmed" when editing someone (details panel,
  phone sheet, person page), the card menu on the tree, also for several people
  at once, and the row menu in the list.
- **A new relative** of an unconfirmed person is unconfirmed too. Otherwise
  adding a father to a hidden family would bring all of it onto the tree.
- **A merge** keeps the mark only when both people had it. The preview warns when
  only one has it.
- **`promote_factsheet`** marks new people who aren't related to anyone
  confirmed and lists them in `unconfirmedPersonIds`. The first people of a tree
  are not marked. Promotion in the app doesn't mark anyone: a person is looking
  at what they add.
- **`import_gedcom`** marks everyone it adds to a tree that already has people,
  because a file brings no link to them. Importing a file in the app marks
  nobody, for the same reason as promotion.
- **`update_person`** sets or clears it, with a reason, and can be undone.

### Suggested links come first

Open relationship proposals about someone unconfirmed are listed at the top of
the tab, under the person the family knows better (confirmed before linked,
linked before unlinked), with the evidence from the proposal. Accept and Reject
are the same decisions as on the research page. Accepting adds the link and
doesn't confirm anyone. A proposal the tree already agrees with is left out.

### "Not ours" is a decision that is kept

Removing someone who turned out to belong to another family loses why, and the
next search finds them again. "Not ours" keeps the person and the reason
(`persons.ruled_out_at`, `ruled_out_reason`) and takes them out of the family:

- Every list of the family leaves them out: the tree, the People page, search,
  exports, the map, tree groups, the dashboard and the assistant's summary. They
  stay `unconfirmed = 1`, so gaps and totals skip them as before. Their own page
  still opens and says why. New queries that list the family need `notRuledOut`.
- Links to people who stay are cut, because a hidden spouse would block adding
  the real one. Links among people ruled out together stay. Open proposals about
  them are declined.
- What was cut or declined is in a change batch of kind `rule_out`. Bringing
  someone back, from the tab, their page or the toast, restores it, except where
  someone else has taken the place since; the toast says how many links are lost.
- Only unconfirmed people can be ruled out, and nobody ruled out can be
  confirmed or merged with someone who isn't.
- The connector sees them marked `notOurs`, with the reason unless they may be
  living: in `search_people`, `get_person` and wherever look-alikes are listed.
  It can't propose them as relatives, confirm them, add a strong look-alike as a
  new person, or merge research into them, and only the user brings them back.
- `propose_relationship` also refuses a link the user has already declined.

## Consequences

- Dashboard totals can be lower than the number of rows on the People page.
- Someone "not ours" is not in an export, so a GEDCOM backup loses them.
- GEDCOM has no field for the mark, so an export and an import in the app
  confirms everyone.
