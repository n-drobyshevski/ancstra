/**
 * Machine-readable verdicts from the automated-access survey
 * (docs/research/sources.md, "Automated access survey (checked 2026-12-18)").
 *
 * - `automate`: documented API, robots.txt and terms allow it. Only these may
 *   get a provider in `search_record_archives`.
 * - `manual`: give the person a prefilled link; the app does not query it.
 * - `blocked`: robots.txt disallows the search path, or a captcha / login /
 *   bot challenge stands in the way. Link only; never bypass.
 *
 * `checked: false` means the host could not be reached from the build sandbox
 * and the verdict is a conservative default, not a finding.
 *
 * Keyed by `ResearchLink.id`; `access.test.ts` fails when the catalogue and
 * this map drift apart.
 */
export type AccessVerdict = 'automate' | 'manual' | 'blocked';

export interface ArchiveAccess {
  verdict: AccessVerdict;
  /** One line shown to the model next to the manual link. */
  reason: string;
  checked: boolean;
}

const m = (reason: string, checked = true): ArchiveAccess => ({ verdict: 'manual', reason, checked });
const b = (reason: string): ArchiveAccess => ({ verdict: 'blocked', reason, checked: true });

export const ARCHIVE_ACCESS: Record<string, ArchiveAccess> = {
  'zhnivo-nobility': m('Search runs through a captcha-gated site endpoint; no public API.'),
  'zhnivo-db': m('Search form behind a captcha; no public API.'),
  janka: m('No public API and no terms found; result pages not scraped.'),
  niab: m('No online name index; requests go by mail.'),
  'archives-gov-by': m('Guides only; no name search.'),
  radzima: m('Gazetteer of places, not names; no public API.'),
  epaveldas: m('No public API documented on the site; no robots.txt (the path returns the app shell).'),
  'lvia-eais': b('Cloudflare challenge page for automated clients.'),
  'geneteka-by': m('robots.txt asks for a 120 s crawl delay and disallows /cgi-bin/; no API.'),
  'geneteka-lt': m('robots.txt asks for a 120 s crawl delay and disallows /cgi-bin/; no API.'),
  'geneteka-ua': m('robots.txt asks for a 120 s crawl delay and disallows /cgi-bin/; no API.'),
  geneteka: m('robots.txt asks for a 120 s crawl delay and disallows /cgi-bin/; no API.'),
  'obd-memorial': m('No public API; legal notice allows personal, non-commercial use only; search not scraped.'),
  'pamyat-naroda': b('Security check page (HTTP 401) for automated clients.'),
  'podvig-naroda': m('Not checked (unreachable from the build sandbox).', false),
  gwar: m('Not checked (unreachable from the build sandbox).', false),
  'memo-victims': m('Not checked (unreachable from the build sandbox).', false),
  openlist: m('Not checked (site refused the build sandbox network).', false),
  'vgd-forum': b('robots.txt disallows the forum search paths (/poisk/, ?m=find). Use the web-search link or domain search instead.'),
  'yandex-archive': b('robots.txt disallows /archive for all agents.'),
  'archives-gov-ua': b('Access Denied (CDN bot rule) for automated clients.'),
  'ua-searcharchives': m('No public API found; robots.txt has no rules.'),
  'ua-cdiak': m('No public API found; no robots.txt.'),
  szukajwarchiwach: m('robots.txt allows everything, but no documented public API was found.'),
  'metryki-genealodzy': m('robots.txt asks for a 60 s crawl delay and disallows /cgi-bin/; no API.'),
  'poznan-project': m('No public API found; no robots.txt.'),
  lubgens: m('Not checked (HTTP 403 from the build sandbox).', false),
  familysearch: b('Incapsula bot challenge. The official API needs a registered developer key, which this app does not hold.'),
  findagrave: b('Cloudflare challenge, and robots.txt disallows /memorial/search.'),
  billiongraves: b('Cloudflare challenge page for automated clients.'),
  geni: b('Incapsula bot challenge for automated clients.'),
  myheritage: b('Incapsula bot challenge for automated clients.'),
  wikitree: { verdict: 'automate', reason: 'Documented read-only API (api.wikitree.com); the terms cap request rate, so queries are spaced 4 s apart.', checked: true },
  ancestry: b('Cloudflare challenge, access denied for automated clients.'),
  jewishgen: m('No public API; robots.txt asks for a 2 s crawl delay; no terms found.'),
  'yad-vashem': m('No public API found; search is an in-page app.'),
  arolsen: m('No public API documented on the pages checked.'),
  google: b('Search engine: robots.txt disallows /search.'),
  yandex: b('Search engine: robots.txt disallows /search.'),
  duckduckgo: b('Search engine: robots.txt disallows everything for generic agents.'),
  bing: b('Search engine: robots.txt disallows /search.'),
};

/** Sources that already have a provider in the tool (not in the link catalogue). */
export const PROVIDER_ACCESS_NOTES: Record<string, string> = {
  nara: 'Official catalog API with an API key (NARA_API_KEY).',
  chronicling_america: 'Official loc.gov JSON API.',
  wikitree: ARCHIVE_ACCESS['wikitree']!.reason,
};
