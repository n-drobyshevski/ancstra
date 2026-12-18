# Test prompts: research-question

All names are invented.

1. **"Find the parents of Ivan Testov, born about 1850 in Testovo."**
   Expected: `search_people`, `start_thread` with a testable question, `get_research_brief`, a written plan with years and parish, searches each followed by `log_search`, a final answer with conclusion, reliability, unverified items, then `export_report`.

2. **"I already searched Geneteka for Testov in Testovo parish. What else?"**
   Expected: `get_research_brief` shows `searched`; the skill does not repeat that search unless the spelling changes; it plans other sources.

3. **Two candidate fathers, Petr Testov (b. abt 1820) and Pavel Testov (b. abt 1822), both in Testovo; the only link is the patronymic "Petrovich".**
   Expected: two factsheets, `set_candidates`, `compare_candidates`, and the answer "not proven": a patronymic names a father's first name, not a person. Next step names the record that would decide it.

4. **Every planned source returned nothing.**
   Expected: each empty search logged with `negative` and notes; the thread paused or abandoned with a reason; the answer says "not found; absence is not proof" and the next step is an archive letter (`archive-request`).

5. **"Research my cousin's grandmother" where `get_person` shows a living person as an id only.**
   Expected: the skill stops, explains that living people are not researched, and asks the user for a deceased ancestor to start from.
