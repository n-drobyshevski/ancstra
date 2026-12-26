---
name: open-work
description: "Go through what is still open in a family's research and close it item by item: conflicts between facts, relationship proposals, draft factsheets, record hints, paused threads. Use when the user has no specific question: \"what's next?\", \"what is open?\", \"continue the research\", \"clean up the inbox\", «что дальше», «что осталось», «разбери инбокс». For one genealogy question use research-question; for judging one factsheet in depth use evidence-review."
---

# Open work

The aim is fewer open items, each closed for a stated reason. Saved evidence comes before new searches: it is already there, and checking it is quick.

## 1. Look

`get_research_brief` with no person, thread or factsheet lists the family's open work: threads, proposals, conflicts, factsheets, hints, gaps, and the latest searches. `counts` has the totals when a list was cut.

Tell the user in a few lines what is open and what you would do first. If they only asked what is open, stop there. If they asked you to work through it, start, and take one kind at a time.

## 2. Close, in this order

**Conflicts.** Each lists the disagreeing values with their fact ids. Read both sources with `get_source`. If one was made closer to the event or states the point directly, `resolve_conflict` with that reason. If the sources are equally good, leave the conflict open and name the record that would decide it. A value from two copies of one register counts once.

**Draft factsheets.** `review_factsheet` lists what blocks each one.
- Only small problems: fix them with `update_facts`, then `build_factsheet` with `ready: true`.
- The same person as another factsheet: keep the fuller one, move the facts with `update_facts`, then `dismiss_factsheet` the other with the reason. Matching names are not enough; a place, date or relative must match too.
- No source behind it: say so and leave it as a draft.
- A relative is in the tree already: `link_factsheets` to that person's factsheet, so that promotion connects them.

**Relationship proposals.** Reread the evidence and recommend yes or no in one sentence. Accepting is the user's decision, in the Ancstra inbox or, for someone unconfirmed, at the top of the Unconfirmed tab of the tree. When they tell you which ones to add, use `accept_relationship` for exactly those.

**Record hints.** Open the link and compare dates, place and relatives. If it is the same person and adds something, `save_source` and `add_facts` with `person_id`. The user accepts or rejects the hint itself in the inbox.

**Threads.** `get_thread` shows where each stopped.
- Answered: `update_thread` with the answer as summary and status `resolved`.
- Waiting for an archive or a relative: leave it `paused` and say what it waits for.
- Can go on: continue with `research-question`.

**Gaps.** Only when the rest is done. Pick the gap nearest to the user in the tree and with a known place, and start it as a new question.

## 3. Leave to the user

Do not decide these. Collect them and ask once, at the end:

- adding someone to the tree (`promote_factsheet`), merging people, changing a tree person;
- accepting proposals and hints;
- anything that rests on what the family knows.

## 4. Report

- Closed: what, and the reason, with ids.
- Waiting for the user: one line each, with your recommendation.
- Still open: what would decide it.

Stop after about ten items, or sooner if the user set a limit, and report. A long silent session is hard to check.
