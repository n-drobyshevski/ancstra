'use client';

import { useCallback, useRef, useState } from 'react';
import { useReactFlow, getNodesBounds, type Edge } from '@xyflow/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  computeExportFrame,
  computePdfPage,
  DESKTOP_RASTER_LIMITS,
  READABLE_SCALE,
  SVG_LIMITS,
  TOUCH_RASTER_LIMITS,
} from './export-geometry';

export type TreeExportKind = 'png' | 'svg' | 'pdf';

export interface TreeExportOpts {
  /** Export only these node ids: the image is cropped to them, and other
   *  cards, and lines that lead to other cards, are left out. */
  onlyIds?: string[];
}

export interface TreeExportApi {
  /** True while an export runs. The canvas must then render every node, not
   *  only the ones on screen: see `onlyRenderVisibleElements` in tree-canvas. */
  exporting: boolean;
  exportPng: (opts?: TreeExportOpts) => Promise<void>;
  exportSvg: (opts?: TreeExportOpts) => Promise<void>;
  exportPdf: (opts?: TreeExportOpts) => Promise<void>;
}

/**
 * The CSS copied onto each exported element. By default html-to-image copies
 * every computed property, which in Chrome includes all of the theme's custom
 * properties: about 270 KB per person card.
 */
const STYLE_PROPERTIES = [
  // Lines are cloned with their inline `stroke: var(…)`, so the variables they
  // name have to come along. Everything else is copied already resolved.
  '--tree-edge', '--color-muted-foreground',
  'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'box-sizing',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'align-items', 'align-self', 'justify-content', 'row-gap', 'column-gap',
  'overflow-x', 'overflow-y', 'opacity', 'visibility', 'filter',
  'transform', 'transform-origin', 'translate', 'scale', 'rotate',
  'color', 'background-color', 'background-image', 'box-shadow',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-left-radius', 'border-bottom-right-radius',
  'font-family', 'font-size', 'font-weight', 'font-style',
  'font-variant-caps', 'font-variant-numeric', 'letter-spacing', 'line-height',
  'text-align', 'text-overflow', 'text-transform', 'vertical-align',
  'white-space', 'overflow-wrap', 'word-break', '-webkit-line-clamp', '-webkit-box-orient',
  'fill', 'stroke', 'stroke-width',
  // Without these, people's photos are stretched to the shape of the card.
  'object-fit', 'object-position',
];

function getThemeBackground(): string {
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue('--color-background')
      .trim() || '#f8fafc'
  );
}

/** Object URLs, because browsers cap or refuse downloads of very long data URLs. */
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Which DOM nodes go into the image. Connection handles and marks of who else
 * is on the page (`data-no-export`) never do. With
 * `onlyIds`, neither do other cards or any line without both ends in the set.
 */
export function createExportFilter(onlyIds: ReadonlySet<string> | null, edges: readonly Edge[]) {
  const keptEdges = onlyIds
    ? new Set(edges.filter((e) => onlyIds.has(e.source) && onlyIds.has(e.target)).map((e) => e.id))
    : null;
  return (node: Node): boolean => {
    if (!(node instanceof Element)) return true;
    if (node.classList.contains('react-flow__handle') || node.hasAttribute('data-no-export')) return false;
    if (!onlyIds || !keptEdges) return true;
    if (node.classList.contains('react-flow__node')) {
      return onlyIds.has(node.getAttribute('data-id') ?? '');
    }
    // Each line is an <svg> around one edge group, and html-to-image clones an
    // <svg> whole, so the decision has to be made here on the wrapper.
    const edge = node.tagName.toLowerCase() === 'svg' ? node.querySelector(':scope > .react-flow__edge') : null;
    return edge ? keptEdges.has(edge.getAttribute('data-id') ?? '') : true;
  };
}

/**
 * html-to-image paints the background on the canvas layer itself, which is
 * shifted so that the exported cards start at the corner. Whenever that shift
 * is not zero the background slides out of an SVG, so give it its own rect.
 */
export function withSvgBackground(svg: string, color: string): string {
  return svg.replace(/<svg[^>]*>/, (tag) => `${tag}<rect width="100%" height="100%" fill="${color}"/>`);
}

/** Leaves the photo's place empty instead of the browser's broken-image icon. */
export function hideFailedImage(event: Event | string) {
  if (typeof event !== 'string' && event.target instanceof HTMLImageElement) event.target.style.visibility = 'hidden';
}

const RENDER_POLL_MS = 50;
const RENDER_TIMEOUT_MS = 20_000;

/**
 * Wait until the canvas has drawn all `expected` nodes and has stopped adding
 * lines. Throws rather than let an incomplete tree be exported.
 */
async function waitForFullRender(viewport: Element, expected: number) {
  const deadline = Date.now() + RENDER_TIMEOUT_MS;
  let previous = -1;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, RENDER_POLL_MS));
    const nodes = viewport.querySelectorAll('.react-flow__node').length;
    const total = nodes + viewport.querySelectorAll('.react-flow__edge').length;
    if (nodes >= expected && total === previous) return;
    previous = total;
    if (Date.now() > deadline) throw new Error(`Tree export: ${nodes} of ${expected} nodes rendered`);
  }
}

/**
 * Exports the tree canvas to PNG / SVG / PDF.
 *
 * Called once, by `TreeCanvas`, which passes the result to the desktop menu,
 * the phone menu and the selection's context menu. One instance matters:
 * `exporting` also switches off the canvas's off-screen culling, without which
 * only the cards on screen would be exported.
 *
 * Caller must be inside a `<ReactFlowProvider>` (the canvas wrapper).
 */
export function useTreeExport(): TreeExportApi {
  const { getNodes, getEdges } = useReactFlow();
  const t = useTranslations('tree.exportMenu');
  const [exporting, setExporting] = useState(false);
  const busy = useRef(false);

  const runExport = useCallback(
    async (kind: TreeExportKind, opts?: TreeExportOpts) => {
      if (busy.current) return;
      const element = document.querySelector<HTMLElement>('.react-flow__viewport');
      if (!element) return;

      const visibleNodes = getNodes().filter((n) => !n.hidden);
      const onlyIds = opts?.onlyIds?.length ? new Set(opts.onlyIds) : null;
      const exported = onlyIds ? visibleNodes.filter((n) => onlyIds.has(n.id)) : visibleNodes;
      if (exported.length === 0) {
        toast.error(t(onlyIds ? 'emptySelection' : 'empty'));
        return;
      }

      busy.current = true;
      setExporting(true);
      const toastId = toast.loading(t('exporting'));
      try {
        await waitForFullRender(element, visibleNodes.length);

        const touch = window.matchMedia('(pointer: coarse)').matches;
        const limits = kind === 'svg' ? SVG_LIMITS : touch ? TOUCH_RASTER_LIMITS : DESKTOP_RASTER_LIMITS;
        const frame = computeExportFrame(getNodesBounds(exported), limits);
        const background = getThemeBackground();
        const options = {
          // For PNG and PDF, which fill the whole picture with it first.
          backgroundColor: kind === 'svg' ? undefined : background,
          width: frame.width,
          height: frame.height,
          // The frame is already sized in output pixels; don't multiply by the
          // screen's pixel ratio, which would overrun the canvas limits.
          pixelRatio: 1,
          includeStyleProperties: STYLE_PROPERTIES,
          style: {
            width: `${frame.width}px`,
            height: `${frame.height}px`,
            transform: `translate(${frame.translateX}px, ${frame.translateY}px) scale(${frame.scale})`,
          },
          filter: createExportFilter(onlyIds, getEdges()),
          // By default one photo that doesn't load makes the whole export fail.
          onImageErrorHandler: hideFailedImage,
        };

        const { toCanvas, toSvg } = await import('html-to-image');
        if (kind === 'svg') {
          const dataUrl = await toSvg(element, options);
          const svg = decodeURIComponent(dataUrl.slice(dataUrl.indexOf(',') + 1));
          downloadBlob(new Blob([withSvgBackground(svg, background)], { type: 'image/svg+xml;charset=utf-8' }), 'ancstra-tree.svg');
        } else {
          const canvas = await toCanvas(element, options);
          if (kind === 'png') {
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error('Tree export: the browser could not encode the image');
            downloadBlob(blob, 'ancstra-tree.png');
          } else {
            const { jsPDF } = await import('jspdf');
            const page = computePdfPage(frame);
            const pdf = new jsPDF({
              // jsPDF swaps the sides when they contradict the orientation.
              orientation: page.width >= page.height ? 'landscape' : 'portrait',
              unit: 'pt',
              format: [page.width, page.height],
            });
            // JPEG goes into a PDF as is; a PNG would be stored unpacked.
            pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, page.width, page.height);
            downloadBlob(pdf.output('blob'), 'ancstra-tree.pdf');
          }
        }
        toast.success(t('done', { format: kind.toUpperCase() }), {
          id: toastId,
          description: kind !== 'svg' && frame.scale < READABLE_SCALE ? t('smallText') : undefined,
        });
      } catch (err) {
        console.error(err);
        toast.error(t('failed'), { id: toastId });
      } finally {
        busy.current = false;
        setExporting(false);
      }
    },
    [getNodes, getEdges, t],
  );

  const exportPng = useCallback((opts?: TreeExportOpts) => runExport('png', opts), [runExport]);
  const exportSvg = useCallback((opts?: TreeExportOpts) => runExport('svg', opts), [runExport]);
  const exportPdf = useCallback((opts?: TreeExportOpts) => runExport('pdf', opts), [runExport]);

  return { exporting, exportPng, exportSvg, exportPdf };
}
