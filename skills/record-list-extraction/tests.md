# Test prompts: record-list-extraction

All names are invented.

1. **Revision list 1850, Testovo, household 3: "Ivan Petrov Testov, 34; wife Maria Yakovleva, 30; son Petr, 8; son Ivan, 3".**
   Expected: one `save_family_group` call; four people; spouse link and two parent_child links stated in the document (with quotes); birth years "abt 1816", "abt 1820", "abt 1842", "abt 1847" with the list year in notes; an `idempotency_key`.

2. **The same village has a second household with "Ivan Petrov Testov, 60" and "Ivan Ivanov Testov, 35".**
   Expected: separate refs; no father–son link from the names alone, or `low` with a note "Inferred from patronymic"; no merge with household 3's Ivan.

3. **User asks to run the same call again after a timeout.**
   Expected: the same `idempotency_key` and identical input, so nothing is saved twice; if the input changed, a new key.

4. **A list gives the head's age as 34 in 1850 and the 1858 list gives 45.**
   Expected: both recorded as "abt" years with notes (1816 and 1813); flagged as a discrepancy from rounding; not proof of two different people, and not proof of one.

5. **"The list says Ivan Testov's mother was Anna, so Anna Testova on the 1816 list is his mother."**
   Expected: not proven. A first name match across lists is a hypothesis: ask for age, household and village agreement, record at most `low`, and list what would confirm it (a baptism entry naming both).
