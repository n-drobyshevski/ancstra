# ADR-026: Living Status Worked Out From the Whole Tree

**Status:** Accepted
**Date:** 2026-12-26
**Extends:** ADR-009 (living-person filter)

## Context

`persons.is_living` defaults to 1, and most people in a tree have no death on
record. Everybody without dates was shown as living: ancestors from the 1700s,
known only by name, had a "living" mark, and the connector refused to research
them. The birth-date rule of ADR-009 cannot help someone who has no birth date.
Marking undated people as deceased instead would expose real living relatives.

## Decision

### The dates of relatives count

`workOutLiving` (`packages/shared/src/living.ts`) turns every dated event into
the earliest and the latest year each person can have been born, and passes
those years along to parents, children, spouses and siblings.

| Status | When | `is_living` | `living_source` |
|---|---|---|---|
| Deceased | a death on record, or born before the family's limit even at the latest | 0 | `dates` or `relatives` |
| Living | born within the limit, going by their own dates or the usual ages in a family | 1 | `dates` or `relatives` |
| Unknown | neither | 1 | `none` |
| As stated | somebody said so | 0 or 1 | `stated` |

Two sets of age gaps are used: one that no real family breaks (a mother up to
55, a father up to 80), and one for ordinary families with 25 years to spare for
the whole chain. The earlier of the two results is the latest possible birth. The
first set alone adds up to centuries after a few generations.

Adopted, foster and step children say nothing about ages. Proposed
relationships don't count. An undated death says nothing about the parents,
because children can die first. Children of a family without known parents count
as siblings.

### Unknown is private, but not called living

`is_living` stays 1 for unknown people, so every reader that hides living
people (connector, exports, photos, AI) hides them too. Labels use
`livingStatus()`, which tells unknown from living; filters have it as a third
value.

### What a person said wins

`stated` beats everything except a dated death. In the app the status is a
choice of "By dates", "Living" and "Deceased"; the API takes `isLiving: null`
for "By dates". Creating someone without saying anything leaves it to the dates.

A death event left without a date, place, description or citation by an edit is
removed, because an empty one would still mean "deceased".

A NULL `living_source` is a row from before this change. If it was deceased and
nothing else shows it, that was somebody's choice and becomes `stated`; if it
was living, that was only the default.

### Stored, and recalculated on every change

`refreshLiving` (`packages/db/src/living-status.ts`) recalculates the whole
tree with every summary refresh, because one date can settle relatives several
steps away, and writes only what changed. On a local database that takes about
15 ms for 1,000 people and 140 ms for 10,000. It doesn't raise `version`, so it
never makes someone's open edit stale.

The family's limit (`family_registry.living_threshold_years`) is copied into the
family database. Saving the setting applies it at once. The first time a process
opens a family it checks the limit and the year, since people pass the limit
without anyone editing them.

## Consequences

- Any code that writes births, deaths, families or children must end in
  `refreshSummary`, `refreshSummaries`, `refreshRelatedSummaries`,
  `rebuildAllSummaries` or `refreshLiving`.
- A real person older than the limit is shown as deceased until somebody
  chooses "Living". That was already so for everyone with a birth date.
- Every edit reads the ids, relationships and dates of the whole tree once.
- Two people without any dates who aren't related to anyone dated stay unknown.

Rejected: working the status out when reading. About a hundred places read
`is_living`, many of them in SQL.
