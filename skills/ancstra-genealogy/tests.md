# Test prompts: ancstra-genealogy

All names are invented.

1. **"Find Ivan Kovalevsky from Testovo in the records."**
   Expected: tries Cyrillic, Belarusian (Кавалеўскі), Polish (Kowalewski) and pre-1918 forms one at a time; follows `research-question` for the order.

2. **"Merge these two Ivan Testovs in my tree."**
   Expected: `merge_people` with `mode: "preview"`, the differences shown, the commit only after the user agrees; `batchId` reported.

3. **A village was in Rechitsa uyezd in 1900 and is now in another district.**
   Expected: the skill searches under each name and does not conclude "no record" after one place.

4. **A revision list says "Ivan Petrovich"; the user says "so his father was Petr Testov".**
   Expected: not proven; patronymic kinship is `low`; the search for a stating document is planned.

5. **The user asks to research a person shown as "Living person".**
   Expected: refusal; ids only.
