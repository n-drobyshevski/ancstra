import type { ReactNode } from 'react';

export type LinkifySegment =
  | { type: 'text'; text: string }
  | { type: 'link'; text: string; href: string };

const URL_PATTERN = /https?:\/\/[^\s<>"]+/gi;
// Characters that end a sentence or a quotation rather than a URL.
const TRAILING = /[.,;:!?)\]}»"'’”]+$/;

/**
 * Split text into plain segments and http(s) links. Only http:// and https://
 * URLs become links. Trailing punctuation is left outside the link, but a
 * closing parenthesis stays when the URL itself contains the opening one.
 */
export function splitLinks(input: string): LinkifySegment[] {
  const segments: LinkifySegment[] = [];
  let last = 0;

  for (const match of input.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    let url = match[0];

    let trimmed = url.replace(TRAILING, '');
    // Keep a ")" that balances a "(" inside the URL, e.g. wiki links.
    while (trimmed.length < url.length && url[trimmed.length] === ')') {
      const opens = (trimmed.match(/\(/g) ?? []).length;
      const closes = (trimmed.match(/\)/g) ?? []).length;
      if (opens > closes) trimmed += ')';
      else break;
    }
    url = trimmed;

    if (!/^https?:\/\/[^/?#\s]+/i.test(url)) continue;

    if (start > last) segments.push({ type: 'text', text: input.slice(last, start) });
    segments.push({ type: 'link', text: url, href: url });
    last = start + url.length;
  }

  if (last < input.length) segments.push({ type: 'text', text: input.slice(last) });
  return segments;
}

/** Render text with clickable links. Line breaks are preserved by the caller's whitespace-pre-wrap. */
export function Linkified({ text }: { text: string }): ReactNode {
  return (
    <>
      {splitLinks(text).map((seg, i) =>
        seg.type === 'link' ? (
          <a
            key={i}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-primary underline-offset-4 hover:underline focus-visible:underline"
          >
            {seg.text}
          </a>
        ) : (
          seg.text
        ),
      )}
    </>
  );
}
