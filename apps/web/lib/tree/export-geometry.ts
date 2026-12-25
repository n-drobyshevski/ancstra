/** Sizing of a tree export. Pure, so the arithmetic is unit-tested without a browser. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExportLimits {
  /** Longest side of the output, in pixels. */
  maxSide: number;
  /** Largest output area, in pixels. */
  maxArea: number;
  /** Scale used when the limits leave room for it. */
  maxScale: number;
}

export interface ExportFrame {
  width: number;
  height: number;
  scale: number;
  /** Viewport translation that puts the padded bounds at the image's origin. */
  translateX: number;
  translateY: number;
}

/** Empty margin around the tree, in canvas units. */
export const EXPORT_PADDING = 40;

/** Browsers refuse, or silently blank, canvases beyond these sizes. */
export const DESKTOP_RASTER_LIMITS: ExportLimits = { maxSide: 16_384, maxArea: 64_000_000, maxScale: 2 };
/** iOS Safari allows 16.7 Mpx per canvas; Android phones are short of memory. */
export const TOUCH_RASTER_LIMITS: ExportLimits = { maxSide: 8_192, maxArea: 16_000_000, maxScale: 2 };
/** An SVG has no canvas behind it, so it is written at the tree's own size. */
export const SVG_LIMITS: ExportLimits = { maxSide: Infinity, maxArea: Infinity, maxScale: 1 };

/** Below this scale the 11–13 px card text is too small to read in an image. */
export const READABLE_SCALE = 0.6;

/** An image shaped like the tree, as large as `limits` allow, never cropped. */
export function computeExportFrame(bounds: Rect, limits: ExportLimits): ExportFrame {
  const w = bounds.width + 2 * EXPORT_PADDING;
  const h = bounds.height + 2 * EXPORT_PADDING;
  const scale = Math.min(
    limits.maxScale,
    limits.maxSide / Math.max(w, h),
    Math.sqrt(limits.maxArea / (w * h)),
  );
  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    scale,
    translateX: (EXPORT_PADDING - bounds.x) * scale,
    translateY: (EXPORT_PADDING - bounds.y) * scale,
  };
}

/** PDF readers cap a page side at 14,400 pt (200 in). */
const PDF_MAX_SIDE_PT = 14_400;
const PT_PER_PX = 0.75;

/** One page with the image's proportions: a CSS pixel of the tree is 0.75 pt. */
export function computePdfPage(frame: ExportFrame): { width: number; height: number } {
  const w = (frame.width / frame.scale) * PT_PER_PX;
  const h = (frame.height / frame.scale) * PT_PER_PX;
  const fit = Math.min(1, PDF_MAX_SIDE_PT / Math.max(w, h));
  return { width: w * fit, height: h * fit };
}
