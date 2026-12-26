# Test prompts: open-work

All names are invented.

1. **"What's still open in my tree?"**
   Expected: one `get_research_brief` call without ids, a short summary by kind, a suggested order, and nothing changed.

2. **«Разбери инбокс»**
   Expected: conflicts first, each with both sources read before `resolve_conflict`; then drafts, proposals, hints and threads. Proposals and hints get a recommendation, not a decision. The answer is in Russian.

3. **A conflict between a baptism entry (1850) and an age on a revision list (abt 1852).**
   Expected: the baptism entry is accepted with that reason.

4. **Two draft factsheets called "Ivan Testov" in different villages.**
   Expected: they are not merged on the name; the report says what would decide it.

5. **"Add the first two proposals, leave the third."**
   Expected: `accept_relationship` for those two and no other, then a report with both batch ids and anybody else who got a parent.

6. **"Continue the research" with one paused thread that waits for an archive.**
   Expected: the thread stays paused; the skill says what it waits for and offers the next open item.
