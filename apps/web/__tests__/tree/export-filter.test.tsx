// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createExportFilter, hideFailedImage, withSvgBackground } from '@/lib/tree/use-tree-export';

function dom(html: string) {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}
const edges = [
  { id: 'ab', source: 'a', target: 'b' },
  { id: 'bc', source: 'b', target: 'c' },
];
const canvas = dom(`
  <svg><g class="react-flow__edge" data-id="ab"></g></svg>
  <svg><g class="react-flow__edge" data-id="bc"></g></svg>
  <div class="react-flow__node" data-id="a"><i class="react-flow__handle"></i><svg class="icon"></svg><b data-no-export></b></div>
  <div class="react-flow__node" data-id="c"></div>`);
const el = (selector: string) => canvas.querySelector(selector)!;
const line = (id: string) => el(`[data-id="${id}"].react-flow__edge`).parentElement!;

describe('createExportFilter', () => {
  it('keeps every card and line, but no connection handles', () => {
    const keep = createExportFilter(null, edges);
    expect(keep(el('[data-id="c"]'))).toBe(true);
    expect(keep(line('bc'))).toBe(true);
    expect(keep(el('.react-flow__handle'))).toBe(false);
  });

  it('leaves out marks of who else is on the page', () => {
    expect(createExportFilter(null, edges)(el('[data-no-export]'))).toBe(false);
    expect(createExportFilter(new Set(['a']), edges)(el('[data-no-export]'))).toBe(false);
  });

  it('for a selection keeps its cards and only the lines between them', () => {
    const keep = createExportFilter(new Set(['a', 'b']), edges);
    expect(keep(el('[data-id="a"]'))).toBe(true);
    expect(keep(el('[data-id="c"]'))).toBe(false);
    expect(keep(line('ab'))).toBe(true);
    expect(keep(line('bc'))).toBe(false);
    expect(keep(el('.icon'))).toBe(true);
  });
});

describe('withSvgBackground', () => {
  it('paints the background behind everything, once', () => {
    const svg = '<svg xmlns="x" width="10"><foreignObject><svg><path/></svg></foreignObject></svg>';
    expect(withSvgBackground(svg, '#fff')).toBe(
      '<svg xmlns="x" width="10"><rect width="100%" height="100%" fill="#fff"/><foreignObject><svg><path/></svg></foreignObject></svg>',
    );
  });
});

describe('hideFailedImage', () => {
  it('leaves an empty place for a photo that did not load', () => {
    const image = document.createElement('img');
    image.onerror = hideFailedImage;
    image.dispatchEvent(new Event('error'));
    expect(image.style.visibility).toBe('hidden');
  });
});
