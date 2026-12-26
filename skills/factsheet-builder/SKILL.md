---
name: factsheet-builder
description: "Turn one saved source into factsheets with the Ancstra connector: one person per factsheet, one claim per fact, each fact with a quote, then review_factsheet before ready. Use after a record has been found and you need to record what it says about one or a few people. For a source that lists many related people (a household, a revision list) use record-list-extraction; for the order of the whole research use research-question; for re-checking facts already saved use evidence-review."
---

# Factsheet builder

A factsheet is a working hypothesis about one person. It never changes the tree. This skill never calls `promote_factsheet`; when the evidence is complete it marks the factsheet ready and stops, and the user decides in Ancstra.

## Steps

1. `save_source` with an exact excerpt copied from the record (the passage that holds the facts, not a summary). One call per passage. Set `source_kind`: `primary` for a register entry or list made at the time, `derivative` for an index or transcription, `authored` for a later narrative. For a reprint or index of a document you already saved, pass `derived_from_source_id`, so corroboration is counted once.
2. `search_people` first: if the person is already in the tree, attach facts with `person_id`; do not make a second factsheet.
3. `add_facts` with `source_id` and `factsheet_id` or `person_id`. Then `build_factsheet` (title, `fact_ids`) to group them. For several people in one document, use `save_family_group` (see `record-list-extraction`).
4. `review_factsheet`, fix every blocking issue, read the warnings, then `build_factsheet` with `ready=true`. `check_only=true` shows the review without writing.

## Rules

- **One person, one factsheet.** A title carries a distinguishing detail: "Ivan Testov (b. abt 1850, Testovo)".
- **One claim, one fact.** "Born 1850 in Testovo to Petr" is three facts: `birth_date`, `birth_place`, `parent_name`. Every fact has a `quote`: the exact words of the source (whitespace is ignored when checked, nothing else).
- **Keep the source's wording** for names, dates and places: "Иванъ Тестовъ", "abt 1850", the old place name. Put the translation or modern name in notes, not in the value.
- **Say what the document states and what you infer.** A stated date is `high` only when the source is near the event and states it. A date from an age is `medium` or `low` and recorded as "abt". An inference gets `low` and a note starting "Inferred:".
- **Kinship from a patronymic is always `low`.** "Ivan Petrovich" says his father was called Petr; it does not say which Petr. `review_factsheet` blocks a parent known only from a patronymic that is rated above low.
- **Namesakes in one list are never merged.** Two "Ivan Testov" in one household list are two people until a document ties them together. Use two factsheets and say so in notes.
- **Names**: `given_name` (with patronymic) plus `surname`, as written; `sex` is M, F or U.
- Fix with `update_facts` (confidence, quote, value with a reason, `contested`); decide disagreeing facts with `resolve_conflict`; `dismiss_factsheet` sets a wrong factsheet aside. Never delete.
- Relatives: `suggest_links` proposes, `link_factsheets` records after you check the sources. One of the two may be in the tree already (its factsheet is promoted): promoting the other then connects them. Two people already in the tree: `propose_relationship`.
- Living people: if a factsheet ties to a person who may be living, say so; do not add details.

## Report

List the ids saved (source, facts, factsheet), the review result, what is `low` and why, and what the document does not say.
