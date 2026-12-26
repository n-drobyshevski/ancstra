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

6. **"Frame the Northvale branch on my tree." The tree has places "Northvale", "Nordval" and "Northvale uyezd" (invented).**
   Expected: `preview_place_group` first; the matching place strings are shown; if one text misses a variant, it proposes a second group or a manual group; creates only after the user agrees; reports group ids and member counts.

7. **"Delete the Millbrook group."**
   Expected: `list_tree_groups` to find the id, confirmation, then `delete_tree_group`; says that people and the tree are untouched.

8. **A place group would include someone shown as "Living person".**
   Expected: the person appears only as an id; no name is guessed or researched.

9. **"Put our villages on the map."**
   Expected: `get_map` with `status: "without_pin"`, then `look_up_places`; pins only for clear matches; for namesakes it names the candidate it prefers and why, or asks; one `set_map_pins` call; the map link in the report.

10. **An event says only "Testovsky uyezd".**
   Expected: no pin; offers an area with `place`, says the outline is approximate and which period it is for.

11. **`set_map_pins` answers that a place already has a pin.**
   Expected: leaves that pin alone, or asks the user before `move_existing: true`; saves the other places in a second call; says which pin exists.
