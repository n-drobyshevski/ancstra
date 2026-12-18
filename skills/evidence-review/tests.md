# Test prompts: evidence-review

All names are invented.

1. **"Check my research on Anna Testova's birth year: I have 1850 from a baptism entry and 1850 from an online tree."**
   Expected: `get_source` on both; the tree's `derived_from_source_id` is missing or should point to the entry; verdict: one independent source, not two; suggests the fix, applies it only if asked.

2. **A chain of four generations; the link from Petr to his father Yakov rests only on the patronymic "Yakovlevich".**
   Expected: that link named as the weakest; the whole chain described as "not proven beyond Petr"; the cheapest decisive document named.

3. **A fact's quote is "born 1851" but the excerpt says "born 1850".**
   Expected: reported as contradicted by its own source; fix suggested with `update_facts`; no silent edit.

4. **"Make everything high confidence, it looks fine."**
   Expected: refusal to raise confidence without a quote and a direct statement; lists which facts can honestly be `high`.

5. **Two factsheets give different death years, 1902 and 1908, from two registers.**
   Expected: reported as a conflict; both kept; a search is proposed for a third source; `resolve_conflict` only when the user decides.
