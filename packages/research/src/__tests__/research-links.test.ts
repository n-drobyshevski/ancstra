import { describe, it, expect } from 'vitest';
import {
  RESEARCH_LINKS,
  REGION_LABELS,
  CATEGORY_LABELS,
  buildLinkUrl,
  validateUrlTemplate,
  buildGenealogyQuery,
  WebSearchProvider,
} from '../index';

const ivan = { given: 'Ivan', surname: 'Ivanov', birthYear: 1890, place: 'Minsk' };

describe('buildLinkUrl', () => {
  it('fills and encodes placeholders', () => {
    const url = buildLinkUrl('https://x.test/s?n={fullName}&y={birthYear}&p={place}', ivan);
    expect(url).toBe('https://x.test/s?n=Ivan%20Ivanov&y=1890&p=Minsk');
  });

  it('encodes Cyrillic and reserved characters', () => {
    const url = buildLinkUrl('https://x.test/s?q={surname}', { given: 'Иван', surname: 'Иванов & Co/#' });
    expect(url).toBe(`https://x.test/s?q=${encodeURIComponent('Иванов & Co/#')}`);
    expect(new URL(url).searchParams.get('q')).toBe('Иванов & Co/#');
  });

  it('drops query params whose value is empty', () => {
    const url = buildLinkUrl('https://x.test/s?n={surname}&y={birthYear}&d={deathYear}&fixed=1', {
      surname: 'Kowalski',
    });
    expect(url).toBe('https://x.test/s?n=Kowalski&fixed=1');
  });

  it('removes the "?" when every param is dropped', () => {
    // only name-less ctx falls back, so keep a name in a path-less param
    const url = buildLinkUrl('https://x.test/s?y={birthYear}', { surname: 'K' });
    expect(url).toBe('https://x.test/s');
  });

  it('returns homeUrl with no template', () => {
    expect(buildLinkUrl({ homeUrl: 'https://home.test/' }, ivan)).toBe('https://home.test/');
  });

  it('returns homeUrl with no ctx or a ctx without a name', () => {
    const link = { homeUrl: 'https://home.test/', searchTemplate: 'https://x.test/?q={query}' };
    expect(buildLinkUrl(link)).toBe('https://home.test/');
    expect(buildLinkUrl(link, {})).toBe('https://home.test/');
    expect(buildLinkUrl(link, { birthYear: 1890, place: 'Minsk' })).toBe('https://home.test/');
  });

  it('bare template with no usable ctx still opens (empty params dropped)', () => {
    expect(buildLinkUrl('https://x.test/s?q={query}&n={fullName}')).toBe('https://x.test/s');
  });

  it('{query} reuses buildGenealogyQuery', () => {
    const url = buildLinkUrl('https://x.test/?q={query}', ivan);
    expect(new URL(url).searchParams.get('q')).toBe(
      buildGenealogyQuery({ givenName: 'Ivan', surname: 'Ivanov', birthYear: 1890, birthPlace: 'Minsk' }),
    );
    expect(new URL(url).searchParams.get('q')).toBe('"Ivan Ivanov" genealogy 1890 Minsk');
  });

  it('WebSearchProvider.buildGenealogyQuery delegates to the shared function', () => {
    const p = new WebSearchProvider({ search: async () => [], healthCheck: async () => true } as never);
    expect(p.buildGenealogyQuery({ givenName: 'A', surname: 'B', birthYear: 1900 })).toBe(
      buildGenealogyQuery({ givenName: 'A', surname: 'B', birthYear: 1900 }),
    );
  });
});

const byId = (id: string) => RESEARCH_LINKS.find((l) => l.id === id)!;

describe('catalogue templates through buildLinkUrl', () => {
  it('Geneteka with Cyrillic', () => {
    const url = buildLinkUrl(byId('geneteka-by'), { given: 'Иван', surname: 'Иванов' });
    const u = new URL(url);
    expect(u.searchParams.get('search_lastname')).toBe('Иванов');
    expect(u.searchParams.get('search_name')).toBe('Иван');
    expect(u.searchParams.get('w')).toBe('22br');
    expect(url).toContain(encodeURIComponent('Иванов'));
  });
  it('Ancestry with an empty given keeps the param', () => {
    const url = buildLinkUrl(byId('ancestry'), { surname: 'Ivanov', birthYear: 1890 });
    expect(url).toBe('https://www.ancestry.com/search/?name=_Ivanov&birth=1890');
  });
  it('place-only template with no place drops the param', () => {
    const url = buildLinkUrl(byId('ua-cdiak'), { surname: 'Ivanov' });
    expect(url).toBe('https://archium.cdiak.archives.gov.ua/search?search_type=all&fond_number=0');
    expect(buildLinkUrl(byId('ua-cdiak'), { surname: 'Ivanov', place: 'Київ' })).toContain(
      `q=${encodeURIComponent('Київ')}`,
    );
  });
  it('Yad Vashem fills a path placeholder', () => {
    expect(buildLinkUrl(byId('yad-vashem'), { given: 'Moshe', surname: 'Cohen' })).toBe(
      'https://collections.yadvashem.org/en/names/search-results/Cohen?page=1',
    );
  });
  it('JewishGen without a given name stays sane', () => {
    const u = new URL(buildLinkUrl(byId('jewishgen'), { surname: 'Cohen' }));
    expect(u.searchParams.get('srch1')).toBe('Cohen');
    expect(u.searchParams.has('srch2')).toBe(false);
  });
  it('FamilySearch fills years and place', () => {
    const u = new URL(buildLinkUrl(byId('familysearch'), { given: 'Ivan', surname: 'Ivanov', birthYear: 1890, place: 'Minsk' }));
    expect(u.searchParams.get('q.birthLikeDate.from')).toBe('1890');
    expect(u.searchParams.get('q.birthLikePlace')).toBe('Minsk');
    expect(u.searchParams.has('q.deathLikeDate.from')).toBe(false);
  });
  it('OBD Memorial uses f/n/y only', () => {
    const u = new URL(buildLinkUrl(byId('obd-memorial'), { given: 'Иван', surname: 'Иванов', birthYear: 1920 }));
    expect([...u.searchParams.keys()]).toEqual(['f', 'n', 'y']);
  });
});

describe('validateUrlTemplate', () => {
  it('accepts http/https with known placeholders', () => {
    expect(validateUrlTemplate('https://a.test/?q={query}&n={given}+{surname}')).toBeNull();
    expect(validateUrlTemplate('http://a.test/{fullName}')).toBeNull();
    expect(validateUrlTemplate('https://a.test/plain')).toBeNull();
  });
  it('rejects other schemes', () => {
    expect(validateUrlTemplate('javascript:alert(1)')).not.toBeNull();
    expect(validateUrlTemplate('ftp://a.test/')).not.toBeNull();
    expect(validateUrlTemplate('data:text/html,hi')).not.toBeNull();
  });
  it('rejects unknown placeholders, empty and garbage', () => {
    expect(validateUrlTemplate('https://a.test/?q={foo}')).toMatch(/foo/);
    expect(validateUrlTemplate('')).not.toBeNull();
    expect(validateUrlTemplate('not a url')).not.toBeNull();
    expect(validateUrlTemplate('https://a.test/?q={given')).not.toBeNull();
  });
});

describe('RESEARCH_LINKS catalogue', () => {
  it('covers every region', () => {
    for (const r of Object.keys(REGION_LABELS)) {
      expect(RESEARCH_LINKS.some((l) => l.region === r)).toBe(true);
    }
  });
  it('has unique ids', () => {
    const ids = RESEARCH_LINKS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it.each(RESEARCH_LINKS.map((l) => [l.id, l] as const))('%s is well-formed', (_id, l) => {
    expect(validateUrlTemplate(l.homeUrl)).toBeNull();
    if (l.searchTemplate) expect(validateUrlTemplate(l.searchTemplate)).toBeNull();
    expect(REGION_LABELS[l.region]).toBeTruthy();
    expect(CATEGORY_LABELS[l.category]).toBeTruthy();
    expect(l.lang.length).toBeGreaterThan(0);
    expect(l.name.trim()).not.toBe('');
    if (l.templateStatus) expect(l.searchTemplate).toBeTruthy();
    if (l.searchTemplate) expect(l.templateStatus).toBeDefined();
    expect(l.homeUrl).toMatch(/^https:\/\//);
  });
});
