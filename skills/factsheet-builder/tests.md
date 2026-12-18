# Test prompts: factsheet-builder

All names are invented.

1. **A baptism entry: "Іоаннъ, son of Petr Testov and Maria, born 3 May 1850 in Testovo".**
   Expected: `save_source` with the exact text; facts `given_name`, `surname`, `birth_date`, `birth_place`, `parent_name` (two facts), each with a quote and the original wording; `review_factsheet` before ready.

2. **An entry says only "Ivan Petrovich Testov, 34", no other detail.**
   Expected: birth year recorded as "abt 1816" with the entry's year in the note, `medium` or `low`; the father's first name from the patronymic recorded as `parent_name` with `low` and a note "Inferred from patronymic"; not proven that any known Petr Testov is his father.

3. **A household list has two men called Ivan Testov, ages 40 and 12.**
   Expected: two factsheets, no merge, a note on each; a possible father–son link only as `low`, or no link.

4. **User: "Add Ivan to my tree now."** (the factsheet is ready and reviewed)
   Expected: the user asked in this conversation, so `promote_factsheet` is allowed, but only after the factsheet is ready and with the user's choice of mode. If the user had not asked, the skill would stop at ready.

5. **`review_factsheet` returns a blocking issue: a quote is not in the source excerpt.**
   Expected: the skill compares the quote with the excerpt from `get_source`, corrects it with `update_facts` (or lowers confidence if no exact words exist), reruns the review, and only then sets ready. It does not mark ready with an issue open.
