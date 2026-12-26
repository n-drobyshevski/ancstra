import { isUtf8 } from 'node:buffer';
import { loadBuffer } from 'cheerio';
import { documentText, elementText } from './html-text';
import { isPublicUrl } from './public-address';

export { documentText, htmlToText, looksLikeHtml } from './html-text';
export { isPublicUrl } from './public-address';

/** Why a page could not be read. */
export type PageProblem =
  /** The address is not a public website. */
  | 'not_public'
  /** No answer, or an error from the site. */
  | 'no_answer'
  /** The site turns programs away or asks for a login. */
  | 'refused'
  /** A PDF, a picture or another file. */
  | 'not_a_page'
  /** Nothing to read: the site builds its pages in the browser. */
  | 'no_text';

export class PageError extends Error {
  constructor(public problem: PageProblem) {
    super(`Cannot read the page: ${problem}`);
  }
}

export interface PageText {
  /** Where the page was in the end, after redirects. */
  url: string;
  title: string | null;
  description: string | null;
  text: string;
}

const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const MAX_BYTES = 5_000_000;
const MAX_TEXT = 100_000;
const MIN_TEXT = 50;

interface ReadPageDeps {
  fetch?: typeof fetch;
  isAllowed?: (url: URL) => Promise<boolean>;
}

/**
 * Open a public web page and return its words. Old sites often use
 * windows-1251 or koi8-r, so the encoding is worked out per page.
 * Every redirect is checked too: a public page may point at a private address.
 */
export async function readPage(address: string, { fetch: get = fetch, isAllowed = isPublicUrl }: ReadPageDeps = {}): Promise<PageText> {
  let url = URL.parse(address);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!url || !(await isAllowed(url))) throw new PageError('not_public');
      const res = await get(url, {
        redirect: 'manual',
        signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Ancstra/1.0; genealogy research tool)', Accept: 'text/html,application/xhtml+xml,text/plain' },
      });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (next) {
        await res.body?.cancel();
        url = URL.parse(next, url);
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new PageError([401, 403, 407, 429, 451].includes(res.status) ? 'refused' : 'no_answer');
      }
      return parse(url.href, res.headers.get('content-type') ?? '', await body(res));
    }
    throw new PageError('no_answer');
  } catch (err) {
    // A name that does not resolve, a broken certificate, a timeout.
    throw err instanceof PageError ? err : new PageError('no_answer');
  }
}

/** The first MAX_BYTES of the answer; the rest of a huge page is not needed. */
async function body(res: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  while (reader && size < MAX_BYTES) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader?.cancel();
  return Buffer.concat(chunks).subarray(0, MAX_BYTES);
}

function parse(url: string, contentType: string, bytes: Buffer): PageText {
  const [type = '', ...params] = contentType.toLowerCase().split(';').map((s) => s.trim());
  if (type && !['text/html', 'application/xhtml+xml', 'text/plain'].includes(type)) throw new PageError('not_a_page');
  const charset = params.find((p) => p.startsWith('charset='))?.slice('charset='.length).replace(/"/g, '');
  // Pages that do not name their encoding are UTF-8 or, on old Russian sites, windows-1251.
  const defaultEncoding = isUtf8(bytes) ? 'utf-8' : 'windows-1251';
  const $ = loadBuffer(bytes, { encoding: { transportLayerEncodingLabel: charset, defaultEncoding } });
  if (type === 'text/plain') {
    const text = $.root().text().trim().slice(0, MAX_TEXT);
    if (!text) throw new PageError('no_text');
    return { url, title: null, description: null, text };
  }
  const clean = (s: string | undefined) => s?.replace(/\s+/g, ' ').trim() || null;
  const h1 = $('h1')[0];
  const title = clean($('title').first().text()) ?? clean(h1 && elementText(h1));
  const description = clean($('meta[name="description"]').attr('content')) ?? clean($('meta[property="og:description"]').attr('content'));
  const text = documentText($).slice(0, MAX_TEXT);
  if (text.length < MIN_TEXT) throw new PageError('no_text');
  return { url, title, description, text };
}
