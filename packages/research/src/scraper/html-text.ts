import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';

const LEFT_OUT = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'nav', 'footer', 'button', 'select', 'textarea']);
const BLOCKS = new Set([
  'address', 'article', 'aside', 'blockquote', 'caption', 'center', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption',
  'figure', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tr', 'ul',
]);
/** Blocks with an empty line around them. */
const SPACED = new Set(['blockquote', 'dl', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ol', 'p', 'pre', 'table', 'ul']);

// Stand-ins for the edges of blocks: several in a row make one break.
const LINE = '\u0001';
const PARAGRAPH = '\u0002';

type Page = NonNullable<ReturnType<CheerioAPI['root']>[0]>;
type Child = Page['children'][number];
type Element = Extract<Child, { attribs: unknown }>;
type Parent = Page | Element;

const isRead = (node: Child): node is Element =>
  node.type === 'tag' && !LEFT_OUT.has(node.name) && node.attribs.hidden === undefined && node.attribs['aria-hidden'] !== 'true';

// Both walks keep their own stack and never change the page: some pages nest
// thousands of tags, and removing elements one by one from a long list of
// siblings kept the server busy for seconds.
function addChildren(todo: (Child | string)[], parent: Parent) {
  for (let i = parent.children.length - 1; i >= 0; i--) todo.push(parent.children[i]!);
}

function findMain(root: Parent): Element | null {
  const todo: Child[] = [];
  addChildren(todo, root);
  for (let node = todo.pop(); node; node = todo.pop()) {
    if (!isRead(node)) continue;
    if (node.name === 'main' || node.attribs.role === 'main') return node;
    addChildren(todo, node);
  }
  return null;
}

/** The words inside one element: a line per block, with tabs between cells. */
export function elementText(root: Parent): string {
  const parts: string[] = [];
  const todo: (Child | string)[] = [];
  addChildren(todo, root);
  for (let node = todo.pop(); node !== undefined; node = todo.pop()) {
    if (typeof node === 'string') parts.push(node);
    else if (node.type === 'text') parts.push(node.data.replace(/\s+/g, ' '));
    else if (!isRead(node)) continue;
    else if (node.name === 'br') parts.push('\n');
    else {
      const gap = SPACED.has(node.name) ? PARAGRAPH : BLOCKS.has(node.name) ? LINE : '';
      parts.push(gap);
      todo.push(node.name === 'td' || node.name === 'th' ? '\t' : gap);
      addChildren(todo, node);
    }
  }
  return parts.join('')
    .replace(/[\u0001\u0002][\s\u0001\u0002]*/g, (edges) => (edges.includes(PARAGRAPH) ? '\n\n' : '\n'))
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').replace(/ ?\t ?/g, '\t').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The words of a page as a person would copy them: a line per paragraph, list
 * item or table row, with tabs between cells.
 */
export function documentText($: CheerioAPI): string {
  const main = findMain($.root()[0]!);
  const text = main ? elementText(main) : '';
  return text.length > 200 ? text : elementText($('body')[0] ?? $.root()[0]!);
}

export const htmlToText = (html: string): string => documentText(load(html));

/** Records saved from the browser button before 2027 hold the page's HTML instead of its words. */
export const looksLikeHtml = (text: string): boolean => /<(?:p|div|br|table|span|ul|ol|h[1-6]|section|article)\b[^>]*>/i.test(text);
