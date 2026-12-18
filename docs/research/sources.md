# Research links

`packages/research/src/links/catalog.ts` is canonical. This document mirrors it; if they differ, the catalogue wins.

These are external sites a researcher opens by hand. In the app they appear in the Research hub and on a person's Record tab. Where a site accepts search parameters in the URL, the link opens prefilled with the person's name, years and place. Living persons always get the plain home page. Each family can add its own links in Settings → Sources (or with "Add link" in the panel).

Optional per-entry `period` (`from`/`to` years) exists only where the entry's own notes state years; it is never guessed. `get_research_brief` uses it, with the person's places, to list sources not yet searched.

Link status:
- **prefilled**: the URL format was checked against the live site.
- **prefilled, reported format**: the format comes from published URLs or libraries, because the live site blocks bots. It may stop working without notice.
- **home page**: the site has no URL search, or needs a form, a captcha or a login.

## Belarus / Lithuania

### Nobility

- **Zhnivo: шляхта і дваранства**: <https://db.zhnivo.com/by/nobility/>
  - Covers: Surname lookup across nobility lists (armorials, GDL military rolls, nobility assembly files). Try Belarusian, Russian and Polish spellings.
  - Search in: be, ru, pl
  - Link: prefilled

### Vital records

- **Zhnivo: генеалагічныя базы**: <https://db.zhnivo.com/by/>
  - Covers: Metric books, revision lists, confession lists, 1926 census. Search form only (captcha).
  - Search in: be, ru, pl
  - Link: home page
- **Янка**: <https://jankaby.com/>
  - Covers: Indexes of metric books, revision lists and inventories (18th–20th c.), mostly Minsk region, shown on a map.
  - Period: 1700–1999
  - Search in: be, ru
  - Link: prefilled
- **Geneteka: Belarus**: <https://geneteka.genealodzy.pl/>
  - Covers: Indexed births (switch to marriages/deaths on the results page).
  - Search in: pl, la, ru
  - Link: prefilled
- **Geneteka: Lithuania**: <https://geneteka.genealodzy.pl/>
  - Covers: Indexed births (switch to marriages/deaths on the results page).
  - Search in: pl, la, ru
  - Link: prefilled

### Archives

- **National Historical Archives of Belarus (НИАБ)**: <https://niab.by/newsite/>
  - Covers: No online name index; genealogy requests by mail.
  - Search in: be, ru, pl, la
  - Link: home page
- **Archives of Belarus**: <https://archives.gov.by/>
  - Covers: Guides to parish registers, censuses, nobility records and regional archives.
  - Search in: be, ru
  - Link: home page
- **Radzima.org**: <https://www.radzima.org/>
  - Covers: Gazetteer of places, churches and parishes in Belarus, Lithuania and Podlasie. Use it to find the parish, not names.
  - Search in: be, ru, pl
  - Link: home page
- **epaveldas.lt**: <https://www.epaveldas.lt/>
  - Covers: Lithuanian digital heritage portal with parish book scans.
  - Search in: lt, pl, la, ru
  - Link: home page
- **LVIA / EAIS**: <https://eais.archyvai.lt/>
  - Covers: Lithuanian State Historical Archives' system; Catholic parish registers online.
  - Search in: pl, la, ru, lt
  - Link: home page

## Russia / Ukraine

### Vital records

- **Яндекс: поиск по архивам**: <https://ya.ru/archive>
  - Covers: Handwriting-recognised full-text search of digitised metric books and revision lists; handles old orthography.
  - Search in: ru
  - Link: prefilled
- **Geneteka: Ukraine**: <https://geneteka.genealodzy.pl/>
  - Covers: Indexed births (switch to marriages/deaths on the results page).
  - Search in: pl, la, ru
  - Link: prefilled

### Military

- **ОБД Мемориал**: <https://obd-memorial.ru/html/>
  - Covers: WWII Soviet fallen and missing. Cyrillic only.
  - Search in: ru
  - Link: prefilled
- **Память народа**: <https://pamyat-naroda.ru/>
  - Covers: WWII service, awards and losses; includes OBD and Podvig Naroda data.
  - Search in: ru
  - Link: prefilled, reported format
- **Подвиг народа**: <https://podvignaroda.ru/>
  - Covers: WWII award documents.
  - Search in: ru
  - Link: home page
- **Память героев Великой войны 1914–1918**: <https://gwar.mil.ru/>
  - Covers: WWI losses and awards.
  - Search in: ru
  - Link: home page

### Repression victims

- **Мемориал: жертвы политического террора**: <https://base.memo.ru/>
  - Covers: About 3 million records of victims of Soviet repression.
  - Search in: ru
  - Link: home page
- **Открытый список**: <https://ru.openlist.wiki/>
  - Covers: Wiki of people repressed in the USSR.
  - Search in: ru, uk, be
  - Link: home page

### Archives

- **Укрдержархів**: <https://archives.gov.ua/>
  - Covers: State Archival Service of Ukraine.
  - Search in: uk
  - Link: home page
- **Міжархівний пошуковий портал**: <https://searcharchives.net.ua/>
  - Covers: Catalogue search across Ukrainian state archives. It is not a name index, so the link searches by birth place.
  - Search in: uk, ru
  - Link: prefilled
- **ЦДІАК: е-ресурс**: <https://archium.cdiak.archives.gov.ua/>
  - Covers: Digitised files of the Central State Historical Archive in Kyiv, including metric books. Search by place.
  - Search in: uk, ru
  - Link: prefilled

### Forums

- **Форум ВГД**: <https://forum.vgd.ru/>
  - Covers: Largest Russian-language genealogy forum; the link searches it through Google because the forum has no URL search.
  - Search in: ru
  - Link: prefilled

## Poland

### Vital records

- **Geneteka**: <https://geneteka.genealodzy.pl/>
  - Covers: Polish parish-record indexes. Pick a voivodeship on the site (the regional entries above link straight in).
  - Search in: pl, la, ru
  - Link: home page
- **Metryki (Skanoteka)**: <https://metryki.genealodzy.pl/>
  - Covers: Browsable metric-book scans.
  - Search in: pl, la, ru
  - Link: home page
- **Poznan Project**: <https://poznan-project.psnc.pl/>
  - Covers: 19th-century marriage index for Greater Poland.
  - Period: 1800–1899
  - Search in: pl, de, la
  - Link: home page

### Archives

- **Szukaj w Archiwach**: <https://www.szukajwarchiwach.gov.pl/>
  - Covers: Scans from Polish state archives; search by place or parish.
  - Search in: pl
  - Link: home page

### Forums

- **Lubgens**: <https://lubgens.eu/>
  - Covers: Lublin-region genealogy society forum.
  - Search in: pl
  - Link: prefilled

## Global / Western

### Vital records

- **FamilySearch**: <https://www.familysearch.org/en/search/>
  - Covers: Free; sign-in needed to see results. Strong for Ukraine, Poland and Belarus too.
  - Search in: any
  - Link: prefilled

### Archives

- **Arolsen Archives**: <https://collections.arolsen-archives.org/en/search>
  - Covers: Nazi-persecution documents and the Central Name Index.
  - Search in: de, en
  - Link: home page

### Family trees

- **Geni**: <https://www.geni.com/>
  - Search in: any
  - Link: prefilled, reported format
- **MyHeritage**: <https://www.myheritage.com/research>
  - Covers: Mostly paid.
  - Search in: any
  - Link: home page
- **WikiTree**: <https://www.wikitree.com/>
  - Covers: Searches through WikiTree+.
  - Search in: en
  - Link: prefilled
- **Ancestry**: <https://www.ancestry.com/search/>
  - Covers: Mostly paid subscription. Regional sites: ancestry.co.uk, .de, .ca, .com.au.
  - Search in: en
  - Link: prefilled, reported format

### Cemeteries

- **Find a Grave**: <https://www.findagrave.com/>
  - Search in: en
  - Link: prefilled, reported format
- **BillionGraves**: <https://billiongraves.com/>
  - Search in: en
  - Link: prefilled, reported format

### Jewish records

- **JewishGen**: <https://www.jewishgen.org/search/Global_Search.php>
  - Covers: Phonetic surname match; search in Latin transliteration. Free login to see records. Strong for Belarus, Lithuania and Ukraine shtetls.
  - Search in: en
  - Link: prefilled
- **Yad Vashem: Shoah Victims' Names**: <https://collections.yadvashem.org/en/names>
  - Covers: Search in Latin transliteration.
  - Search in: en, he, ru
  - Link: prefilled

## Web search

### Web search

- **Google**: <https://www.google.com/>
  - Covers: Query is quoted name + "genealogy" + years + place.
  - Search in: en, ru
  - Link: prefilled
- **Yandex**: <https://yandex.ru/>
  - Covers: Better coverage of Russian-language and Cyrillic sources.
  - Search in: en, ru
  - Link: prefilled
- **DuckDuckGo**: <https://duckduckgo.com/>
  - Search in: en
  - Link: prefilled
- **Bing**: <https://www.bing.com/>
  - Search in: en
  - Link: prefilled

## Automated access survey (checked 2026-12-18)

Question for each catalogue site: may the app query it automatically from the server? Method: one `robots.txt` request and one request to the home page per host, plus the terms page where a link was found, sent with `User-Agent: AncstraResearchBot/0.1 (+https://github.com/n-drobyshevski/ancstra)`, at least 2 s apart. No search result pages were fetched. `robots.txt` is read as RFC 9309 says: 4xx = no restrictions, 5xx = assume everything disallowed, a challenge page or a 403 is not a `robots.txt`. The machine-readable copy is `packages/research/src/archive-search/access.ts` (a test keeps it in step with the catalogue).

Verdicts:
- **automate**: documented API, and robots.txt and terms allow it. Only these get a provider in `search_record_archives`.
- **manual**: the app only builds a prefilled link. Reasons: no public API, a crawl delay too long for an interactive tool, or a site that offers search only through a form.
- **blocked**: robots.txt disallows the search path, or a captcha, login or bot challenge stands in the way. Link only; the challenge is never bypassed.

"Not checked" means the host could not be reached from the build sandbox (connection failed, HTTP 403 or "access limited for your network"). The verdict there is a conservative default, not a finding. The bot challenges below were seen from a datacenter address; a person's browser usually passes them, which is why these sites stay as manual links.

| Site (catalogue id) | API | robots.txt (search paths) | Terms on automated access | Captcha / login / challenge | Verdict |
|---|---|---|---|---|---|
| Zhnivo nobility (`zhnivo-nobility`) | none found | allows all except `/wp-admin/` and a different REST namespace | no terms found | search page loads a captcha key endpoint (`.../v1/captcha`, `.../v1/key`) | manual |
| Zhnivo databases (`zhnivo-db`) | none found | same host, same rules | no terms found | captcha (stated in catalogue notes; consistent with the above) | manual |
| Янка (`janka`) | none found | 404, no restrictions | no terms found | none seen on home page | manual (no API; result pages not scraped) |
| НИАБ (`niab`) | none | 404, no restrictions | no terms found | none | manual (no online name index) |
| Archives of Belarus (`archives-gov-by`) | none | not retrieved (connection failed) | no terms found | none on home page | manual |
| Radzima.org (`radzima`) | none found | disallows many paths (`/*/users/`, `/*/postcard/`, `/mapa`, ...), not the gazetteer | no terms found | none | manual (places, not names) |
| epaveldas.lt (`epaveldas`) | none documented on the site | `/robots.txt` returns the app shell (HTML), so no rules | no terms found | none on home page | manual |
| LVIA / EAIS (`lvia-eais`) | none found | `/robots.txt` answers with a Cloudflare challenge ("Just a moment...", `cf-mitigated: challenge`) | not read (behind challenge) | Cloudflare challenge | blocked |
| Geneteka (`geneteka`, `geneteka-by`, `geneteka-lt`, `geneteka-ua`) | none found | `Crawl-delay: 120`; `Disallow: /cgi-bin/` | no terms found | none on home page | manual (120 s delay rules out interactive use) |
| Metryki / Skanoteka (`metryki-genealodzy`) | none found | `Crawl-delay: 60`; `Disallow: /cgi-bin/` | no terms found | none | manual |
| ОБД Мемориал (`obd-memorial`) | none found | `Allow: /` | legal notice (`/html/legal-info.htm`): content is provided "только для личного использования без извлечения коммерческой выгоды" (for personal use without commercial gain) | login link; search not tried | manual |
| Память народа (`pamyat-naroda`) | none found | 404, no restrictions | not read | "Проверка безопасности" page, HTTP 401 | blocked |
| Подвиг народа (`podvig-naroda`) | not checked (unreachable from the build sandbox) | not checked | not checked | not checked | manual |
| Память героев ВВ 1914-18 (`gwar`) | not checked (unreachable from the build sandbox) | not checked | not checked | not checked | manual |
| Мемориал: жертвы террора (`memo-victims`) | not checked (unreachable from the build sandbox) | not checked | not checked | not checked | manual |
| Открытый список (`openlist`) | none found | not checked (answered "access limited for your network", HTTP 403) | not checked | network block | manual |
| Форум ВГД (`vgd-forum`) | none found | `Disallow: /poisk/`, `/?m=find&a`, `/index.php?m=find&a`, `/?m=contents` | user agreement (`docs.vgd.ru/agreement`) read: no clause on automated access found | none on forum pages | blocked (direct search disallowed; use the web-search link or `domain_search`) |
| Yandex Archive (`yandex-archive`) | none found | `User-agent: *` has `Disallow: /archive` | not read | SmartCaptcha not tested | blocked |
| Ukrderzharkhiv (`archives-gov-ua`) | none found | `/robots.txt` answers "Access Denied" (CDN rule) | not read | Access Denied for automated clients | blocked |
| Interarchive portal (`ua-searcharchives`) | none found | 200, only comments (no rules) | no terms found | none on home page | manual |
| ЦДІАК archium (`ua-cdiak`) | none found | 404, no restrictions | no terms found | none on home page | manual |
| Szukaj w Archiwach (`szukajwarchiwach`) | no documented API found | `Disallow:` empty (everything allowed) | no terms found | none on home page | manual |
| Poznan Project (`poznan-project`) | none found | 404, no restrictions | no terms found | none | manual |
| Lubgens (`lubgens`) | none found | not checked (HTTP 403 from the build sandbox) | not checked | not checked | manual |
| FamilySearch (`familysearch`) | official API, needs a registered developer key and OAuth: <https://developers.familysearch.org/> | disallows `/*/search/catalog/results`, `/search/all-collections/results/`, `/tree/person`, ... | not read (behind challenge) | Incapsula challenge on the search page | blocked (the app holds no developer key) |
| Find a Grave (`findagrave`) | none found | `User-agent: *` has `Disallow: /memorial/search`; AI crawlers (ClaudeBot, GPTBot, ...) are disallowed entirely | not read (behind challenge) | Cloudflare challenge | blocked |
| BillionGraves (`billiongraves`) | none found | `User-agent: *` allows all; AI crawlers disallowed | not read (behind challenge) | Cloudflare challenge ("Just a moment...") | blocked |
| Geni (`geni`) | a developer API with OAuth exists (not verified here; needs an app key) | `/robots.txt` answers with an Incapsula page | not read | Incapsula challenge | blocked |
| MyHeritage (`myheritage`) | none found | `/robots.txt` answers with an Incapsula page | not read | Incapsula challenge | blocked |
| WikiTree (`wikitree`) | read-only API: <https://www.wikitree.com/wiki/Help:API_Documentation>. Host `api.wikitree.com` | `www`: `Crawl-delay: 4`, search paths allowed. `api.wikitree.com/robots.txt` is `Allow: /$` then `Disallow: /`; that host exists only for the documented API, so it is treated as an API gateway, not a crawl target | Terms of Service (`/about/terms.html`): "You agree not to use or launch any automated system, including without limitation, "robots," "spiders," or "offline readers," that accesses the Website in a manner that sends more request messages to our servers in a given period of time than a human can reasonably produce". Also "No Personal Information Harvesting" (includes WikiTree IDs) | none for the API | **automate** (existing provider; one request per 4 s, honest User-Agent; living profiles are dropped) |
| Ancestry (`ancestry`) | none public | `/robots.txt` answers "Access denied" (Cloudflare) | not read | Cloudflare challenge | blocked |
| JewishGen (`jewishgen`) | none found | `Crawl-delay: 2`; `/ViewMate/` and two `/family/` paths disallowed; search paths allowed | no terms found | none on the search page; some databases need a free account (not tested) | manual |
| Yad Vashem names (`yad-vashem`) | none found | `Disallow: /photosarchive/*` only | not read | none on home page; search is an in-page app | manual |
| Arolsen Archives (`arolsen`) | none documented on the pages checked | `Allow: /` | legal notice read: no clause on automated access; a separate "Terms of use" page was not read | none on home page | manual |
| Google, Yandex, Bing (`google`, `yandex`, `bing`) | paid or limited search APIs only | `Disallow: /search` for generic agents | not read | bot checks on automated queries | blocked |
| DuckDuckGo (`duckduckgo`) | none official | `Disallow: /` for generic agents | not read | bot checks | blocked |

Providers that are not in the link catalogue but are already in `search_record_archives`:

| Site | API | robots.txt | Verdict |
|---|---|---|---|
| NARA catalog | official API with a key (`NARA_API_KEY`), documented by the National Archives | `catalog.archives.gov/robots.txt` is `Disallow: /` for crawlers; the API is the intended channel for programs | automate (existing; needs the key, else `unavailable`) |
| Chronicling America (loc.gov) | official JSON API (`fo=json`) | `www.loc.gov/robots.txt` disallows only `/cgi-bin/`, `/web_arch/` and a few staff paths | automate (existing) |

Result: the only catalogue source with an `automate` verdict is WikiTree, and it already had a provider. No new automated source was added. Everything else is a manual link, so `search_record_archives` returns a prefilled URL per source for the requested region.

### Domain-restricted web search

Forums and memory-book sites (VGD forum, Lubgens, Open List) close their own search to programs, but search engines index their pages. `domain_search` asks the configured web-search backend (`SEARXNG_URL`, or `BRAVE_API_KEY`) for `(site:forum.vgd.ru OR site:lubgens.eu OR site:ru.openlist.wiki) "Given Surname"`, then drops every result whose host is not on the list. SearXNG has no `site:` operator of its own: it forwards the query to the engines enabled on that instance, and only some of them honour it. An engine that ignores `site:` yields an empty answer, not a wrong one, so treat "empty" from `domain_search` as weak evidence. It adds no paid API and no secret, and it never contacts the target sites.

## Search tips

- Try Belarusian, Russian, Polish and Lithuanian spellings of a name, plus pre-1918 orthography.
- Start with Radzima to find the parish, then search Geneteka, Zhnivo or Yandex Archive.
- JewishGen and Yad Vashem need Latin transliteration.
- Claude can fetch these links with the MCP tool `get_research_links`. The [ancstra-genealogy skill](../../skills/ancstra-genealogy/README.md) adds research guidance for the Claude app.
