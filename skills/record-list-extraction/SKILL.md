---
name: record-list-extraction
description: "Turn a revision list (ревизская сказка), a szlachta list, a household or family list into people, facts and links with one save_family_group call. Use when one document names several people of one household or village. For one person from one record use factsheet-builder; for the overall research order use research-question; for checking the result use evidence-review."
---

# Record list extraction

One list, one `save_family_group` call: it saves the source, the people (as factsheets), their facts and the links in one go. All input is checked first and every problem is listed with its path; nothing is written until it passes.

## Steps

1. Get the text of the list entry (or the whole household) exactly as written. If the site blocks you, ask the user to paste it. Do not save what you could not read.
2. Split it into people. Write each as a `ref` (your own key, e.g. "head", "wife", "son1") with a `title` such as "Ivan Testov (b. abt 1804)".
3. For each person, facts: `given_name` (with patronymic), `surname`, `sex`, `birth_date` (as "abt …"), `residence`, `occupation`, `religion`, and relatives' names. Every fact has a `quote`, the exact words of the excerpt.
4. Links between refs: `parent_child` (`from_ref` is the parent), `spouse`, `sibling`, each with a confidence.
5. Call `save_family_group` with `source` ({`title`, `excerpt`, `locator`, `source_kind`}, or {`id`} of one saved earlier), `people`, `links`, `thread_id`, and an `idempotency_key`.
6. Then `review_factsheet` for each factsheet, and report.

## Rules

- **Kinship stated in the document is a fact and a link.** "His wife Maria", "his son Petr" become `spouse_name` or `child_name` facts and a link, at the confidence the wording allows (`high` with a quote).
- **Kinship inferred from a patronymic is `low`**, and the note says so: "Inferred from patronymic; the list does not state it." Two men on a list, one "Petr Ivanov" and one "Ivan Petrov", are not father and son because the names fit.
- **Repeated names are never merged.** Two "Ivan Testov" on one list are two refs. Say what separates them (age, position in the household). Across lists (the 1811 and 1816 revisions), a match is a hypothesis: name, age, village and household must agree, and even then record the link as `low` or `medium` with the reasons in notes.
- **Ages become approximate birth years**: age 34 on a list of 1850 is `birth_date` "abt 1816". The value says "abt"; the note says "age 34 on the list of 1850". Ages on revision lists are often rounded; do not make them `high`.
- **Women** appear under a husband's surname or only by a relationship ("wife of …"); record the wording as written. Revision lists often count only men: absence of a woman is not evidence she did not exist.
- Keep the source's orthography and place names; put translations in notes.
- **Idempotency**: pass an `idempotency_key` (for example "revision-1850-testovo-household-3"). If the call is retried with the same key and the same input, the first result is returned and nothing is saved twice. A different input with the same key is an error. Without a key, a repeat saves everything again. Use a new key for a new list.
- Limits: up to 50 people and 200 links per call. Split a big village list by household.
- Living people: ties to living people are blocked at review. Do not add details about them.

## Report

The ids returned (source, factsheets, facts, links), which facts are `low` and why, which people might be the same as someone in another list (not merged), and what the list does not say.
