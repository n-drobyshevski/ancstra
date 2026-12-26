---
name: archive-request
description: "Draft a letter to an archive from a gap in the tree: who, the place under its names of the period, parish, years, and fond/opis/delo only if known. Drafts only; never sends. Use when a search ends with \"a person is needed\" or the user asks for an archive request. For finding the gap use research-question; for places and spellings use ancstra-genealogy."
---

# Archive request

You write a draft. The user reads it, edits it and sends it. You never send it, never claim it was sent and never invent anything an archive would check.

## Steps

1. Find the gap. `find_research_gaps` (with `person_id`) and `get_research_brief` show what is missing and what was already searched. Pick one gap: a birth record, a revision-list entry, a marriage. A letter about one gap is answered; a letter about ten is not.
2. Gather the facts from the tree and saved sources only (`get_person`, `get_source`). Living people are ids only; do not write about them.
3. Fix the place as it was named then: village, parish (church and denomination), volost, uyezd, governorate; and the modern district. If the village changed district, give every name. The Gomel reference in `ancstra-genealogy/reference/gomel-region.md` lists governorates, uyezds and archives for that region.
4. Years: the range of the search, with the reason (age on a later record, a marriage year). A narrow range is cheaper for the archive.
5. Shelfmarks: fond (фонд), opis (опись), delo (дело). Write them only when the user or a saved source gave them. Otherwise write "unknown" (Russian: "неизвестны"). Never guess a number.
6. Draft the letter. Say what is wanted (a copy or extract of the entry, or a check whether the book survives), and ask for the price and the way to pay. Keep it short and polite.

## Language

- Offer the letter in the language the archive works in: Russian or Belarusian for Belarusian archives. Ask which if unclear.
- Put an English summary beside it for the user: who, where, years, what is asked, what is unknown.
- Keep the source's spelling of names; add other spellings as "also written as …".

## Letter outline

- Greeting, one line about who is writing and why (genealogical research).
- The person: name (spellings), patronymic if known, approximate birth year and how it is known.
- The place: village, parish, volost, uyezd, governorate, modern district.
- The request: which record, which years, which books if known.
- Known shelfmarks, or "fond, opis and delo are unknown to me".
- What is wanted back: copy, extract or a statement that nothing was found; fee and payment method.
- Thanks, name and contact left blank for the user to fill in.

## Limits

- Draft only. Say "draft, not sent".
- No invented fond numbers, prices, addresses, e-mail addresses or reply times. The user finds the archive's contact details; `get_research_links` can point to its page.
- Record the draft in the thread with `update_thread` (summary line) if the user wants it tracked; log nothing as a search until the archive answers, then `log_search` with the outcome.
