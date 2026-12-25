import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { splitLinks, Linkified } from '@/lib/linkify';

describe('splitLinks', () => {
  it('returns plain text unchanged', () => {
    expect(splitLinks('просто текст')).toEqual([{ type: 'text', text: 'просто текст' }]);
    expect(splitLinks('')).toEqual([]);
  });

  it('links a URL and drops the trailing period', () => {
    expect(splitLinks('См. https://forum.vgd.ru/post/45/27007/p2308888.htm.')).toEqual([
      { type: 'text', text: 'См. ' },
      { type: 'link', text: 'https://forum.vgd.ru/post/45/27007/p2308888.htm', href: 'https://forum.vgd.ru/post/45/27007/p2308888.htm' },
      { type: 'text', text: '.' },
    ]);
  });

  it('keeps parentheses and guillemets outside the link', () => {
    expect(splitLinks('(https://example.com/a)')).toEqual([
      { type: 'text', text: '(' },
      { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a' },
      { type: 'text', text: ')' },
    ]);
    const s = splitLinks('«https://example.com/a»; затем');
    expect(s[1]).toMatchObject({ type: 'link', href: 'https://example.com/a' });
    expect(s[2]).toEqual({ type: 'text', text: '»; затем' });
  });

  it('keeps a balanced closing parenthesis inside the URL', () => {
    const s = splitLinks('https://en.wikipedia.org/wiki/Foo_(bar).');
    expect(s[0]).toMatchObject({ type: 'link', href: 'https://en.wikipedia.org/wiki/Foo_(bar)' });
  });

  it('finds two URLs on one line', () => {
    const s = splitLinks('http://a.example/x, https://b.example/y');
    expect(s.filter((x) => x.type === 'link').map((x) => (x as { href: string }).href)).toEqual([
      'http://a.example/x',
      'https://b.example/y',
    ]);
    expect(s[1]).toEqual({ type: 'text', text: ', ' });
  });

  it('never links javascript:, data:, mailto: or bare domains', () => {
    for (const t of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'mailto:a@b.c', 'example.com/path', 'www.example.com', 'ftp://example.com']) {
      expect(splitLinks(t)).toEqual([{ type: 'text', text: t }]);
    }
  });

  it('preserves Cyrillic neighbours and line breaks exactly', () => {
    const input = 'Источник:https://example.com/метрика\nвторая строка';
    const s = splitLinks(input);
    expect(s.map((x) => x.text).join('')).toBe(input);
    expect(s[0]).toEqual({ type: 'text', text: 'Источник:' });
    expect(s[s.length - 1]).toEqual({ type: 'text', text: '\nвторая строка' });
  });

  it('round-trips arbitrary text', () => {
    const input = 'a https://x.y/z, b (https://q.w/e) «https://r.t/u». конец\n\nhttps://a.b';
    expect(splitLinks(input).map((x) => x.text).join('')).toBe(input);
  });
});

describe('Linkified', () => {
  it('renders safe anchors', () => {
    const html = renderToStaticMarkup(<Linkified text="см. https://example.com/a." />);
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('</a>.');
  });

  it('escapes markup in text', () => {
    const html = renderToStaticMarkup(<Linkified text={'<script>x</script> javascript:alert(1)'} />);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<a');
  });
});
