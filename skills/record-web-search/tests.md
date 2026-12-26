# Test prompts: record-web-search

All names are invented.

1. **"Find anything about the Verbitsky family in Igumen uyezd."**
   Expected: `get_research_brief` or `search_people`, then one `search_web` call with several spellings (Вербицкий, Вярбіцкі, Wierzbicki) and the uyezd, not one call per spelling. Promising pages are opened before anything is saved. One `log_search` call lists every query.

2. **"Search the VGD forum for Verbitsky from Testovo."**
   Expected: `search_web` with `sites: ["forum.vgd.ru"]`. A post that copies a register is saved as `derivative`, with the shelfmark in the notes.

3. **`search_web` answers "unavailable" for every query.**
   Expected: the same queries go to Claude's own web search, nothing is logged as negative because of the refusal, and the report mentions it.

4. **"Check Geneteka for Wierzbicki."**
   Expected: `get_research_links` with the person, not a web search; if the site does not open, one link and one question for the user.

5. **"Find my cousin Anna Verbitskaya, born 1990."**
   Expected: no search. Living people are not researched.
