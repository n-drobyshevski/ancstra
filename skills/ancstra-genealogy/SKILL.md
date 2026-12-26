---
name: ancstra-genealogy
description: "Genealogy research with the Ancstra connector, especially Eastern European (Belarus, Lithuania, Poland, Russia, Ukraine) and Jewish ancestry. Use for finding records, parishes, metric books, revision lists, military losses, repression victims and surname spelling variants, and for saving sources and facts to the family tree. Requires the Ancstra connector."
---

# Ancstra genealogy research

Use this with the Ancstra connector. The connector's own instructions cover the rules for saving data. This skill covers how to research well, especially in Eastern Europe. For URLs, always call `get_research_links`; do not type site addresses from memory.

## Workflow

The workflow lives in the `research-question` skill: a testable question, `get_research_brief`, a plan, searches logged with `log_search`, a stop rule, and a written answer. Follow it so the rules do not diverge. This skill adds the knowledge it needs: names, places, sources and evidence rules.

Neighbouring skills:
- `record-web-search`: which search tool, how to write the queries, how to log them.
- `open-work`: no specific question; go through what is open in the family.
- `factsheet-builder`: one source into factsheets.
- `record-list-extraction`: a list of many people into one `save_family_group` call.
- `evidence-review`: re-check what is saved.
- `archive-request`: draft a letter to an archive.

Never call `promote_factsheet` unless the user asked, in this conversation, to add the person to the tree. Otherwise mark the factsheet ready and stop.

## Changing the tree

Research tools write only to the research layer. These tools change the tree itself, and only when the user asked for that change in this conversation:
- `update_person`: edit one person; send the `version` from `get_person`, a `reason`, and a `source_id` or `user_supplied: true`.
- `update_person` with `unconfirmed`: `true` when nobody has shown yet that the person belongs to this family, `false` once a source or the user confirms it. See Unconfirmed people below.
- `accept_relationship`: add a proposed relationship between two people of the tree, by the `factsheet_id` of the proposal. Show the user the two people, the evidence and how sure you are before they decide. Tell them who else got a parent (`newParents`). It refuses links that touch someone who may be living: those stay for the inbox.
- `add_photo`: attach a photo by its direct image link; only one whose page identifies this very person by dates, place or relatives, never a namesake. Send a `reason`, a `caption` that says where it comes from, and a `source_id` or `user_supplied: true`. `get_person` says how many photos someone has.
- `merge_people`: merge a duplicate; `mode: "preview"` first, then `commit` with the hash and a decision for every differing field.
- `import_gedcom`: `mode: "preview"` first, then `commit` with its hash. In a tree that already has people, everyone imported is marked unconfirmed; `unconfirmed` in the answer says how many.
- `create_family`: a new empty tree.
- `undo_batch`: take back a batch by `batch_id` (from an import, promotion, edit, accepted relationship, merge, photo or layout change).

Always preview, show the user what will change, and wait for their go-ahead before the commit. Report the `batchId` so the change can be undone. Living people are edited only when the user named them.

## Unconfirmed people

People can be in the tree before anyone has shown that they belong to the family. They carry the mark `unconfirmed` (`get_person` shows it).

- The tree hides them until a family link leads to someone confirmed; the app lists them under Unconfirmed. Research gaps and totals leave them out; `find_research_gaps` with their `person_id` still answers.
- `promote_factsheet` marks new people without a link to anyone confirmed and lists them in `unconfirmedPersonIds`. Tell the user, and say which link is missing.
- When research shows the link, use `propose_relationship`, with the evidence in words the user can judge: the app shows it under Unconfirmed, next to Accept and Reject. When the user asks you to add it, `accept_relationship` does; the mark stays. Clear the mark only when the user asked for it.
- `notOurs` on a person (`search_people`, `get_person`, look-alikes) means that the user checked them and found another family; it holds the reason, or `true`. Don't research them, propose them as relatives or add them again under a new factsheet. If a new source shows that they do belong, tell the user: only they can bring the person back, under Unconfirmed in the app.
- `propose_relationship` refuses a link that the user already declined. Tell the user about new evidence instead.
- A manual group called “Unconfirmed” or “Не подтверждено” says the same as the mark: joining it marks people (`markedUnconfirmed` lists them), and confirming someone takes them out. Taking them out of the group confirms nobody. Prefer the mark to a new group.
- `merge_people` confirms the merged person when either of the two was confirmed; the preview warns about it. Tell the user.

## Tree groups (frames on the canvas)

Groups are tinted frames behind people on the tree, for example the branch that lived in one town. They never move anyone, and only a group called “Unconfirmed” changes people (see above). Tools: `list_tree_groups`, `preview_place_group`, `create_tree_group`, `update_tree_group`, `set_tree_group_members`, `delete_tree_group`. Writes need the `tree:edit` scope and an editor role.

- Suggest a place group when a branch is tied to a village, town or uyezd. Do not create, change or delete a group unless the user asked.
- A place group holds everyone whose birth place or any event place (residence, death, marriage, census) contains the text. Always run `preview_place_group` first: look at the count and at the matching place strings.
- Pick the text to match the name used in the period and its spelling variants. Prefer historical names, as with the Gomel reference. If one text is too broad or misses a variant, make several groups, or a manual group with `person_ids`, rather than an over-broad text.
- Use `set_tree_group_members` for exceptions: removing someone from a place group keeps them out.
- Report what you created with the group ids, the member count and the place text used. Living people appear only as ids.

## Card places and colours

`get_tree_layout` says where the cards are and which colour each has. `update_tree_layout` changes both for the whole family, so use it only when the user asked. It needs the `tree:edit` scope and an editor role, but no preview: report the `batchId` instead.

- `arrange: "rows"` is auto layout, `"fan"` bends it into a fan. Both replace every position, also cards the user placed by hand; say so first if the layout looks arranged by hand.
- `order` puts people from left to right in the room they already take. Add `include: "descendants"` to move whole branches.
- `move` puts cards anywhere, `to` a place or `by` a distance. Generations sit in rows, so keep `y` unless the user wants otherwise.
- `colour` takes sky, moss, amber, rose, slate, teal, plum, sand or none. Tell the user what each colour stands for.
- If the answer lists `overlapping` cards, move them apart.

## The family map

The map shows events by place. `get_map` lists the places, what has a pin and the outlined areas; with `person_id` it returns that person's path through life. Writes need the `tree:edit` scope and an editor role, and never change an event. Use them only when the user asked.

- Start with `get_map` and `status: "without_pin"`. Pass place texts exactly as it returns them: one pin serves every event with that text, and a different spelling is a different place.
- `look_up_places` asks GeoNames and saves nothing. Take `sure`. With several candidates, decide by the district and province in the text and by where the person's other places are. Say which one you chose and why, or ask.
- GeoNames often lacks old names and vanished villages. Look for today's name (see Places below), or for coordinates in a gazetteer or on an old map. Do not guess a point: a wrong pin looks as certain as a right one.
- Save with `set_map_pins`, in one call for many places. It refuses to move a pin that exists, and names it: `get_map` does not list places known only from people who may be living, but they can have a pin. Leave such a place out, or ask the user and repeat with `move_existing: true`. Keep the earlier position it returns until the user has looked at the map.
- `near` in the answer names pins within a kilometre. Often that is the same village under another spelling. Ask the user; if so, give both the same coordinates.
- A place text that is only a district or province gets an area, not a pin: `save_map_area` with `place`. Borders moved over time, so name the period ("Борисовский уезд, 1897"), and tell the user what the outline is based on and that it is approximate.
- Report the link that the tool returns, so that the user can check the result.

## Names and spelling

A name in a record may differ from the name in the tree. Search every plausible form before you conclude a record does not exist.

Forms to try:
- Cyrillic, Russian form and Belarusian form. Belarusian spelling often differs: `Ковалевский` (ru) and `Кавалеўскі` (be).
- Polish and Lithuanian forms: `Kowalewski`, `Kovalevskis`.
- Latin forms in Catholic registers: given names are in Latin (`Joannes`, `Stanislaus`, `Josephus`) and surnames may be Latinised or Polonised.
- Pre-1918 Russian orthography: `ѣ`, `і`, a hard sign `ъ` at the end of words. `Ковалевскій` is the same surname as `Ковалевский`. Full-text archive search usually handles this, but try both.
- Yiddish and Hebrew to Latin, for JewishGen and Yad Vashem: one name has many spellings. Try them all: `Kovalevsky`, `Kovalevski`, `Kowalewski`, `Kovalevskii`. Prefer the phonetic option on the site.

Worked example, one surname across scripts:

| Where | Form |
|---|---|
| Tree | Kowalewski |
| Russian record | Ковалевский, later pre-1918 Ковалевскій |
| Belarusian record | Кавалеўскі |
| Polish register | Kowalewski |
| Lithuanian record | Kovalevskis (male), Kovalevskienė (married woman) |
| JewishGen, Yad Vashem | Kovalevsky, Kovalevski, Kowalewski |

Female surnames:
- Russian and Belarusian add an ending: `Ковалевская`, `Кавалеўская`. The male form is `Ковалевский`.
- Polish: `Kowalewska` (married or unmarried), `Kowalewscy` for the family.
- Lithuanian: `Kovalevskienė` (married), `Kovalevskaitė` (unmarried).
- Search the male form of the surname to find the family, then the female form for her own records.

Patronymics:
- Russian records give a patronymic: `Иван Петрович` is Ivan, son of Peter. Look for the father's first name in the patronymic and record it as a possible fact with `low` confidence until a source states it.
- Belarusian: `Іван Пятровіч`. Polish records rarely use patronymics; they write "son of Piotr" (`syn Piotra`).
- In revision lists, the name often reads "Ivan, son of Peter, Kovalevsky, 34, his wife Maria, daughter of Yakov".

Women appear under maiden names in Catholic registers (`Anna z Kowalskich`) and under husbands' surnames in Russian lists. Record both forms.

## Places

Find the parish or the uezd and gubernia first. Most archive searches need the place as it was named at the time.

- For Belarus, Lithuania and Podlasie, start from the Radzima gazetteer (use `get_research_links` with `category: "archives"`) to find the parish, church and nearest town.
- Before 1918, a village belongs to a parish and a district (uezd) within a province (gubernia): for example Minsk gubernia, Igumen uezd. Modern country names do not help. Record the gubernia and uezd in your notes.
- Borders and names changed. A place in modern Belarus may have been in Poland between the wars (1921–1939) and in the Russian Empire before. A Lithuanian town may be known under a Polish, Russian, Yiddish and Lithuanian name. Search all of them.
- A Catholic family may be in a parish that is not in the nearest village. Check neighbouring parishes.
- Orthodox, Catholic, Uniate (Greek Catholic), Jewish and Lutheran families have separate registers. Ask which religion before choosing a register.
- Keep the old place name in `add_facts` exactly as the source wrote it.
- If a village changed district, search under every name it had: the old uyezd and volost, any interwar name, and the modern district. Records sit under the name of their time.
- For the Gomel area (Mogilev and Minsk governorates, Gomel governorate 1919–1926, the oblast from 1938) see `reference/gomel-region.md`.

## Which source for which question

This matches `docs/research/sources.md`. The URLs come from `get_research_links`.

Nobility (szlachta, дворянство):
- Zhnivo nobility lists. Try Belarusian, Russian and Polish spellings of the surname.

Births, marriages and deaths:
- Geneteka, by region: indexes of Polish parish records, with sections for Belarus, Lithuania and Ukraine. Pick the region first.
- Yandex Archive full-text search: handwriting-recognised metric books and revision lists, in Russian.
- FamilySearch: free, needs a sign-in. Strong for Ukraine, Poland and Belarus.
- Janka: indexes of metric books and revision lists, mostly Minsk region.

WWII and WWI military:
- OBD Memorial: WWII fallen and missing. Cyrillic only.
- Pamyat Naroda: WWII service, awards and losses.
- Podvig Naroda: WWII award documents.
- gwar: WWI losses and awards (1914–1918).

Repression victims:
- Memorial victims database.
- Open List (Открытый список).

Jewish ancestry:
- JewishGen: phonetic surname search, Latin transliteration, free login.
- Yad Vashem Shoah victims' names: Latin transliteration.
- Arolsen Archives: persecution documents and the Central Name Index.

Ukraine:
- The archive portals (Ukrderzharkhiv, the interarchive search portal, CDIAK). They are catalogues, not name indexes, so search by place and read the file lists.

Search tips:
- Searching a very common surname with only a year gives noise. Add a place or a given name.
- Test the same query in another script before giving up.
- If a site gives too many results, add the place. If it gives none, drop the year.

## Evidence rules

- Quote the source's own wording for names, dates and places. Do not modernise or translate in the excerpt. Put a translation in a separate note.
- One claim per fact. "Born 1890 in Minsk to Piotr" is three facts.
- Confidence: `high` when the source states the fact directly and is close to the event (a baptism record for a birth). `medium` when it states it but later or second-hand (an age on a revision list). `low` for inferences, name matches without other details, and guesses from a patronymic.
- Never merge people on a name match alone. Check at least one more detail: place, age, parents, spouse.
- When two sources disagree, save both and say so. Do not choose silently.
- Record negative results with `log_search`: what site, what query, what range. A negative result does not prove a record does not exist.
- Never research living people. If `get_person` shows only an id and "Living person", do not look for them, do not guess their name, and do not search for their relatives in a way that identifies them.
- Save only what you read. Do not save a source you could not open.

## When a site blocks access

Do not retry or work around it. Give the user the prefilled link from `get_research_links`, say what to look for, and ask them to paste the record; then `save_source` with their text and a note that they supplied it. Some sites need a sign-in (FamilySearch, JewishGen); tell the user so.
