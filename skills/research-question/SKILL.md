---
name: research-question
description: "The workflow for answering one genealogy question with the Ancstra connector, from a testable question to a written answer with its reliability. Use when the user asks \"who were the parents of…\", \"where was … born\", \"is X the same person as Y\", or any question that needs more than one search. For turning one document into factsheets use factsheet-builder; for re-checking evidence already saved use evidence-review; for lists of many people use record-list-extraction; for writing to an archive use archive-request; for names, spellings and Eastern European sources use ancstra-genealogy; for running the searches use record-web-search; when there is no specific question use open-work."
---

# Research question

This skill owns the order of work. `ancstra-genealogy` says where to look and how names vary, `record-web-search` how to run the searches; this skill says what to do and when to stop. Never type a URL from memory: `get_research_links` gives them.

## 1. Phrase a testable question and open a thread

A testable question names one person, one thing to find out, and what would count as an answer.

- Weak: "research the Testov family".
- Good: "Who were the parents of Ivan Testov, born abt 1850 in Testovo? Answer = a record naming his father and mother, or a list that places him in a household."

Find the person with `search_people` or `get_person`. Then call `start_thread` (title, `person_id`, summary). Pass `thread_id` to every later call so the user can follow. If the person is living (shown as an id only), stop and say so.

## 2. Read the brief

Call `get_research_brief` with `thread_id` (or `person_id`). Read: what is known and from which source, what is unsourced, the open work, `searched` (the search log) and `not_searched`. Do not repeat a logged search unless you will change the query, the spelling or the place, and say what you changed. If the brief is not enough, `list_research` and `get_source` show saved excerpts.

## 3. Write a plan before searching

Write the plan in the chat, short:

- Which document could answer: a baptism entry, a revision list, a marriage, a confessional list, a land record.
- Which years: from the person's birth year, plus or minus the age error. Revision lists fall in set years, so list the revisions that fit.
- Which place, under the names of the period: parish, volost, uyezd, governorate. If a village changed district, search under every name it had.
- Which sources, in order.

`update_thread` can hold the plan in the summary. Change the plan when you learn something; do not follow it blindly.

## 4. Search, and log every search

`record-web-search` has the details. In short:

- Send all spellings of one search in one `search_web` call; use your own web search for English pages, `get_research_links` with `person_id` for databases with their own search form, and `search_record_archives` for the archives it covers.
- After each round, one `log_search` call with every query you ran, its `outcome` (`found`, `negative` or `inconclusive`) and, unless something was found, `notes` on what you looked at (site, years, spelling). Empty results are logged too: they stop the next search from repeating them.
- When a search finds a record you rely on, `save_source` with an exact excerpt first, so that `log_search` can carry its `research_item_id`. Turn the source into facts with `factsheet-builder` (one person) or `record-list-extraction` (a list).
- If a site blocks access, give the user the prefilled link and ask them to paste the record. Never save a page you could not read.

## 5. Stop rule

Stop when one of these is true:

1. The question is resolved: the answer is supported by a source that states it, or by two independent sources.
2. The plan is exhausted: every planned source was searched under every plausible spelling and place, and each was logged.
3. A person is needed: the answer needs a visit, a paid copy, an archive letter or a family member. Say exactly what to ask. `archive-request` drafts the letter.

Do not keep searching for the sake of it, and do not stop after one empty search. Set the thread's status with `update_thread` (`resolved`, `paused`, `abandoned`) and a reason.

## "Which of these is the father?" questions

When several people could fill a role:

1. Make a factsheet for each candidate (`factsheet-builder`).
2. `set_candidates` with `thread_id`, `role` (parent, child, spouse, sibling or same_person) and each candidate's `factsheet_id`, `status` (open, likely, rejected) and a `reason`. A rejected candidate needs a reason and is kept.
3. `compare_candidates` shows each candidate's facts, contradictions with the target and date checks (impossible, unlikely, ok, unknown). It never picks a winner. You decide, and you say why.
4. If two candidates stay possible, the answer is "not proven" (see below).

## 6. Answer

Write the answer in four parts:

- **Conclusion**: one sentence, using the right word: "proven", "probable", "possible", "not proven".
- **Reliability**: how many independent sources, whether any is primary, what the review issues are. Use `get_factsheet` (`independentSources`) and `review_factsheet`.
- **Unverified**: what you assumed, what you could not open, what is only a patronymic inference, which searches are still open.
- **Next steps**: the cheapest search that could change the answer.

Then `update_thread` with the answer as summary, and `export_report` with `thread_id` for the written report. List the saved ids.

"Not proven" is a valid answer. Say it when sources conflict, when the only link is a name match, or when kinship rests on a patronymic. Never raise confidence to make an answer cleaner.

## Limits

- Research tools write only to the research layer. Do not call `promote_factsheet` unless the user asked, in this conversation, to add the person to the tree.
- Living people: ids only, no research.
- Save only what you read. Quote the source's wording.
