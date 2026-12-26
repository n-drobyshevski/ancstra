import { describe, expect, it, vi } from 'vitest';
import { htmlToText, isPublicUrl, looksLikeHtml, PageError, readPage } from '../scraper/read-page';

const allow = async () => true;
const answer = (body: BodyInit | null, init: ResponseInit = {}) =>
  vi.fn<typeof fetch>(async () => new Response(body, { headers: { 'content-type': 'text/html' }, ...init }));
const problem = (p: Promise<unknown>) => p.then(() => 'read', (e) => (e instanceof PageError ? e.problem : e));
/** Cyrillic text as windows-1251 bytes. */
const cp1251 = (text: string) => Uint8Array.from([...text].map((c) => {
  const code = c.charCodeAt(0);
  return code >= 0x410 && code <= 0x44f ? code - 0x410 + 0xc0 : code;
}));
const LONG = 'Роспись Вербицких из Любчи, составленная по метрическим книгам и ревизским сказкам.';

describe('isPublicUrl', () => {
  const at = (...ips: string[]) => async () => ips;
  it.each([
    'http://127.0.0.1/', 'http://localhost/', 'http://2130706433/', 'http://10.1.2.3/', 'http://172.20.0.1/', 'http://192.168.0.1/',
    'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://[fd12::1]/', 'http://[::ffff:10.0.0.1]/', 'http://0.0.0.0/',
    'file:///etc/passwd', 'ftp://example.org/', 'http://user:secret@example.org/',
  ])('refuses %s', async (url) => {
    expect(await isPublicUrl(new URL(url), at('127.0.0.1'))).toBe(false);
  });
  it('refuses a public name with any private address', async () => {
    expect(await isPublicUrl(new URL('https://example.org/'), at('93.184.216.34', '10.0.0.5'))).toBe(false);
    expect(await isPublicUrl(new URL('http://search.railway.internal/'), at('fd12:3456::1'))).toBe(false);
  });
  it('allows a public site', async () => {
    expect(await isPublicUrl(new URL('https://example.org/'), at('93.184.216.34', '2606:2800:220:1::1'))).toBe(true);
  });
});

describe('htmlToText', () => {
  it('keeps lines and table cells apart and leaves menus out', () => {
    const text = htmlToText(`
      <body><nav>Главная Форум</nav><h1>Ревизская  сказка</h1>
      <p>Деревня <b>Любча</b>,<br>1858 год</p>
      <table><tr><td>Семён Вербицкий</td><td>23</td></tr><tr><td>Агафья&nbsp;Ивановна</td><td>21</td></tr></table>
      <script>track()</script><footer>© 2020</footer></body>`);
    expect(text).toBe('Ревизская сказка\n\nДеревня Любча,\n1858 год\n\nСемён Вербицкий\t23\nАгафья Ивановна\t21');
  });
  it('leaves out hidden parts, and reads the main part when it holds the text', () => {
    const long = 'Метрическая запись о рождении. '.repeat(10).trim();
    expect(htmlToText(`<p hidden>a</p><div aria-hidden="true">b</div><div aria-hidden="false">c</div>`)).toBe('c');
    expect(htmlToText(`<div>Реклама</div><main><nav>Меню</nav><p>${long}</p></main>`)).toBe(long);
    expect(htmlToText('<div>Весь текст здесь</div><main>Коротко</main>')).toBe('Весь текст здесь\nКоротко');
  });

  it('reads very long and very deep pages without stalling', () => {
    const started = performance.now();
    expect(htmlToText(`${'<nav>x</nav>'.repeat(80_000)}<p>end</p>`)).toBe('end');
    expect(htmlToText(`${'<div>'.repeat(20_000)}deep`)).toBe('deep');
    // Removing the menus one by one took 19 seconds.
    expect(performance.now() - started).toBeLessThan(4_000);
  });

  it('tells saved HTML from saved words', () => {
    expect(looksLikeHtml('<p class="x">Семён</p>')).toBe(true);
    expect(looksLikeHtml('Семён <ок. 1835> сын Ивана')).toBe(false);
  });
});

describe('readPage', () => {
  it('reads the title, the description and the words', async () => {
    const fetch = answer(`<title> Род \n Вербицких </title><meta name="description" content="Роспись"><body><p>${LONG}</p></body>`);
    expect(await readPage('https://example.org/a', { fetch, isAllowed: allow })).toEqual({
      url: 'https://example.org/a', title: 'Род Вербицких', description: 'Роспись', text: LONG,
    });
  });
  it.each([
    ['the header', 'text/html; charset=windows-1251', ''],
    ['a meta tag', 'text/html', '<meta http-equiv="Content-Type" content="text/html; charset=windows-1251">'],
    ['no place at all', 'text/html', ''],
  ])('decodes windows-1251 named in %s', async (_, type, meta) => {
    const fetch = answer(cp1251(`<html><head>${meta}<title>Архив</title></head><body>${LONG}</body></html>`), { headers: { 'content-type': type } });
    const page = await readPage('http://example.org/', { fetch, isAllowed: allow });
    expect(page.title).toBe('Архив');
    expect(page.text).toBe(LONG);
  });
  it('checks where a redirect leads', async () => {
    const fetch = answer(null, { status: 302, headers: { location: 'http://10.0.0.1/admin' } });
    const isAllowed = async (url: URL) => url.hostname === 'example.org';
    expect(await problem(readPage('https://example.org/', { fetch, isAllowed }))).toBe('not_public');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('gives up on a redirect loop', async () => {
    const fetch = answer(null, { status: 301, headers: { location: '/again' } });
    expect(await problem(readPage('https://example.org/', { fetch, isAllowed: allow }))).toBe('no_answer');
  });
  it('says why a page cannot be read', async () => {
    const read = (fetch: typeof globalThis.fetch) => problem(readPage('https://example.org/', { fetch, isAllowed: allow }));
    expect(await read(answer('no', { status: 403 }))).toBe('refused');
    expect(await read(answer('no', { status: 404 }))).toBe('no_answer');
    expect(await read(answer('%PDF', { headers: { 'content-type': 'application/pdf' } }))).toBe('not_a_page');
    expect(await read(answer('<body><div id="root"></div></body>'))).toBe('no_text');
    expect(await read(vi.fn(async () => { throw new TypeError('fetch failed'); }))).toBe('no_answer');
    expect(await problem(readPage('not an address', { isAllowed: allow }))).toBe('not_public');
  });
});
