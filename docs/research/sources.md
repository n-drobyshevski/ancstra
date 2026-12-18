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

## Search tips

- Try Belarusian, Russian, Polish and Lithuanian spellings of a name, plus pre-1918 orthography.
- Start with Radzima to find the parish, then search Geneteka, Zhnivo or Yandex Archive.
- JewishGen and Yad Vashem need Latin transliteration.
- Claude can fetch these links with the MCP tool `get_research_links`. The [ancstra-genealogy skill](../../skills/ancstra-genealogy/README.md) adds research guidance for the Claude app.
