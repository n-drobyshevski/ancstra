import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';

const LEFT_OUT = 'script, style, noscript, template, svg, iframe, nav, footer, button, select, textarea, [hidden], [aria-hidden="true"]';
const BLOCKS = new Set([
  'address', 'article', 'aside', 'blockquote', 'caption', 'center', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption',
  'figure', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tr', 'ul',
]);
/** Blocks with an empty line around them. */
const SPACED = new Set(['blockquote', 'dl', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ol', 'p', 'pre', 'table', 'ul']);

// Stand-ins for the edges of blocks: several in a row make one break.
const LINE = '\u0001';
const PARAGRAPH = '\u0002';

/**
 * The words of a page as a person would copy them: a line per paragraph, list
 * item or table row, with tabs between cells.
 */
export function documentText($: CheerioAPI): string {
  $(LEFT_OUT).remove();
  const main = $('main, [role="main"]').first();
  const root = main.text().trim().length > 200 ? main : $('body');

  const parts: string[] = [];
  const read = (nodes: ReturnType<typeof root.contents>) => nodes.each((_, node) => {
    if (node.type === 'text') {
      parts.push(node.data.replace(/\s+/g, ' '));
      return;
    }
    if (node.type !== 'tag') return;
    if (node.name === 'br') {
      parts.push('\n');
      return;
    }
    const gap = SPACED.has(node.name) ? PARAGRAPH : BLOCKS.has(node.name) ? LINE : '';
    if (gap) parts.push(gap);
    read($(node).contents());
    parts.push(node.name === 'td' || node.name === 'th' ? '\t' : gap);
  });
  read(root.contents());

  return parts.join('')
    .replace(/[\u0001\u0002][\s\u0001\u0002]*/g, (edges) => (edges.includes(PARAGRAPH) ? '\n\n' : '\n'))
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').replace(/ ?\t ?/g, '\t').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const htmlToText = (html: string): string => documentText(load(html));

/** Records saved from the browser button before 2027 hold the page's HTML instead of its words. */
export const looksLikeHtml = (text: string): boolean => /<(?:p|div|br|table|span|ul|ol|h[1-6]|section|article)\b[^>]*>/i.test(text);
