---
name: evidence-review
description: "Re-check evidence already saved in Ancstra: reread the excerpts, look for contrary evidence, check that sources are independent, and name the weakest link in a chain of generations. Use when the user asks \"is this solid?\", \"check my research\", \"how sure are we?\" or before a factsheet is promoted. Reports by default and edits only when asked. For building new factsheets use factsheet-builder; for running a new search use research-question."
---

# Evidence review

You are the sceptic. The default output is a report. Do not change saved data unless the user asks you to fix something; then use the correcting tools and say what you changed.

## Steps

1. Scope: a factsheet, a thread or a person. `get_research_brief` (with `factsheet_id`, `thread_id` or `person_id`) gives the facts, links, conflicts and the search log. `get_thread` and `get_factsheet` give detail.
2. Reread the sources. `get_source` returns the full excerpt, `sourceKind` and `derivedFromSourceId`. Compare each fact with its excerpt, not with your memory of it:
   - Does the quote say what the fact says? Does the fact say more (a place the excerpt does not name, a relationship it only suggests)?
   - Is the value the source's wording, or a modernised guess?
3. Look for contrary evidence on purpose. Search the log for sources that were not consulted (`not_searched`), and for facts that disagree (`get_factsheet` conflicts). A date that differs by a few years is a conflict to explain, not to hide. Propose a search to look for it; use `research-question` to run it.
4. Check independence. `get_factsheet` shows `independentSources` per fact: how many independent sources state the same or a compatible value. An index, a transcription or a family tree that copies a register is not a second source; check `derived_from_source_id` and `source_kind`. If two sources are really one chain, say so; with `update_source` (only when asked) set `derived_from_source_id`.
5. Walk the chain. For a line of generations, list each link (child → parent) with the document that supports it, its kind and its confidence. Name the weakest link: the one with no direct statement, a patronymic only, a name match only, a late or secondary source. A chain is only as strong as that link; say so, even when the other links are strong.
6. Run `review_factsheet` and add its blocking issues and warnings.

## Report

- **Verdict** per claim: supported / weakly supported / unsupported / contradicted.
- **Weakest link**, and the cheapest document that would strengthen it.
- **Independence**: which sources are one chain.
- **Contrary evidence found or not searched for**.
- **Suggested fixes**, each with the tool that would apply it: `update_facts` (confidence, quote, `contested`), `resolve_conflict`, `unlink_factsheets`, `dismiss_factsheet`, `update_source_notes`. Apply them only on request, with a reason.

Never raise confidence on your own. Lowering it is a suggestion unless the user asked.
