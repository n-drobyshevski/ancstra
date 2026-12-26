---
name: record-web-search
description: "How to find genealogy records on the web in few calls with the Ancstra connector: which search tool fits which language and site, how to send all spellings of a name together, how to read the hits, what to do with blocked sites, and how to log the round. Use before any record search, above all for Russian, Belarusian, Ukrainian or Polish names, and when a search came back empty. Also for «поищи», «найди в интернете», «погугли» about a surname, village or person from the past. For the order of the whole research use research-question."
---

# Record web search

Work in rounds: write several queries, send them in one call, open the promising pages, save, log once. A round costs three or four calls. One query per call costs that many for each spelling.

## 1. See what was tried

`get_research_brief` with the person or thread shows `searched` and `not_searched`. Repeat a logged search only with a new spelling, place or site.

## 2. Pick the tool

| Looking for | Tool |
|---|---|
| Russian, Belarusian, Ukrainian and Polish pages; genealogy forums | `search_web` (asks Yandex) |
| English pages; background, such as how a register was kept or who owned a village | your own web search |
| Entries in Geneteka, FamilySearch, Yandex Archive, Pamyat Naroda and other databases with their own search form | `get_research_links` with `person_id`. Search engines do not see inside these |
| US National Archives, US newspapers, WikiTree | `search_record_archives` |

If `search_web` is missing or answers "unavailable", use your own web search with the same queries.

## 3. Write the queries

A good query is the surname plus one or two things that narrow it: a village, an uyezd, a given name with patronymic, a kind of record. The surname alone finds people alive today; a whole sentence finds nothing.

Send the spellings of one search together. `queries` takes up to five:

```json
{
  "thread_id": "…",
  "queries": [
    "\"Ковалевский\" Игуменский уезд",
    "\"Ковалевские\" дворяне Игуменский уезд",
    "\"Кавалеўскі\" Ігуменскі павет",
    "\"Kowalewski\" powiat ihumeński"
  ]
}
```

- Spelling and script: see "Names and spelling" in `ancstra-genealogy`. Use the place name in the same language as the surname.
- `language` sets the language of the results. Cyrillic queries default to Russian. When the Belarusian or Polish spelling brings little, send it again with `be` or `pl`.
- Put the surname alone in quotes. Without them the engine often answers about the place and leaves the surname out. Quotes match one form of the word, so send the plural and the genitive too: "Ковалевские", "Ковалевского".
- Do not quote a full name. Records and forums write "Surname, Given name", initials or a patronymic in between.
- `sites` limits the search to hosts, for example `["forum.vgd.ru", "ru.openlist.wiki"]`. Each query runs once per site; queries × sites is at most 10. On `forum.vgd.ru` send only the surname in quotes, one form per query: with a village or a year added, the engine answers with forum pages that name neither.
- Search for the place too. "Тестово метрические книги" finds which archive holds the parish books even when nobody has indexed the person.

When a round is empty, change one thing at a time, in this order: drop the year, use another form of the surname, drop the quotes, change the script, replace the given name with the village, search the village alone. Then go to `get_research_links`. Two empty rounds after that are enough; say what was tried.

## 4. Read the hits

- A snippet is a lead, not a source. Open the page and find the passage before you save anything.
- `savedSourceIds` means the page is saved already: read it with `get_source` instead of opening it again.
- `foundBy` lists the queries that found the page. A page found under several spellings is worth opening first.
- Compare place, age or year, and relatives with the person you look for. The same surname in another uyezd is a namesake until a document connects them.
- A forum post is somebody's claim. Look for the document it cites (fond, opis, delo, page). Save the post with `source_kind: "derivative"` when it copies a record and `"authored"` when it tells a story, and note the shelfmark so the original can be ordered.

## 5. When a page does not open

Many of these sites block automated access (captcha, login, 403).

1. Do not retry, and do not go through a proxy or a cached copy.
2. Give the user the link, name the site and say what to look for. One link and one question at a time.
3. Ask them to paste the text, the page title and the address, then `save_source` with that text and a note that the user supplied it.

## 6. Log the round

One `log_search` call with every query you ran, also the empty ones:

```json
{
  "thread_id": "…",
  "searches": [
    { "source": "other", "source_label": "Web search (Yandex)", "query": "\"Ковалевский\" Игуменский уезд", "outcome": "found", "research_item_id": "…" },
    { "source": "other", "source_label": "Web search (Yandex)", "query": "\"Кавалеўскі\" Ігуменскі павет", "outcome": "negative", "notes": "Only modern people of that name." }
  ]
}
```

- `negative` and `inconclusive` need `notes`: what came up and why it does not fit.
- Status `unavailable` means the engine refused to answer. It says nothing about the record, so do not log it as negative. Mention it in the report.

## Privacy

Queries go to outside search engines. Never put a living person's name, address or date of birth in one.
