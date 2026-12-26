/**
 * Pins are pictures drawn on demand. MapLibre asks for an image by its id, and
 * the id says all there is to know, so a cluster can ask for one it adds up
 * itself: `pin|kind|state|label|#rrggbb:3;~#rrggbb:1`. A `~` makes it pale.
 */

/** One color: a filled disc. Several meanings: a ring with a share for each. */
export type PinKind = 'disc' | 'ring' | 'disc-cluster' | 'ring-cluster';
export type PinState = '' | 'hover' | 'selected';

export const PIN_PREFIX = 'pin|';
export const pinImageId = (kind: PinKind, state: PinState, label: string, segments: string) =>
  `${PIN_PREFIX}${kind}|${state}|${label}|${segments}`;

const DOT = 7;
const RING = 4.5;
/** A pale part keeps an edge in its full color, or it would be lost on the light land. */
const PALE_EDGE = 1.5;
export const PALE = 0.28;

/** By the number of events, so that the area grows with it, and wide enough for the text. */
export function pinRadius(kind: PinKind, label: string, count: number): number {
  if (!label) return DOT;
  const padding = kind.startsWith('ring') ? RING + 3 : 5;
  const cluster = kind.endsWith('cluster') ? 2 : 0;
  return Math.max(Math.min(9 + 1.2 * Math.sqrt(count), 30) + cluster, label.length * 3.6 + padding);
}

export interface PinInk {
  surface: string;
  ink: string;
  font: string;
}

/** Null for an id that isn't one of ours. */
export function drawPin(id: string, { surface, ink, font }: PinInk, ratio: number): ImageData | null {
  if (!id.startsWith(PIN_PREFIX)) return null;
  const [, kind, state, label, list] = id.split('|') as [string, PinKind, PinState, string, string];
  const segments = list.split(';').flatMap((part) => {
    const [color, share] = part.split(':');
    return Number(share) > 0 ? [{ color: color!.replace('~', ''), pale: color!.startsWith('~'), share: Number(share) }] : [];
  });
  const cluster = kind.endsWith('cluster');
  const ring = kind.startsWith('ring');
  const r = pinRadius(kind, label, Number(label) || 1);
  /** Room for the white edge, and for what goes around it. */
  const edge = cluster || state ? 6 : 2;
  const size = 2 * (r + edge);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.ceil(size * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx || segments.length === 0) return null;
  ctx.scale(canvas.width / size, canvas.height / size);
  ctx.translate(size / 2, size / 2);
  const disc = (radius: number, color: string, alpha = 1) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, 2 * Math.PI);
    ctx.fill();
    ctx.globalAlpha = 1;
  };

  // A cluster opens up into several pins; a marked pin has a firm outline.
  if (state) disc(r + 5, ink);
  else if (cluster) disc(r + 5, segments.every((s) => s.color === segments[0]!.color) ? segments[0]!.color : ink, 0.22);
  disc(r + 2, surface);

  const total = segments.reduce((sum, s) => sum + s.share, 0);
  let angle = -Math.PI / 2;
  for (const { color, pale, share } of segments) {
    const next = angle + (share / total) * 2 * Math.PI;
    ctx.fillStyle = color;
    ctx.globalAlpha = pale ? PALE : 1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, angle, next);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (pale) {
      ctx.strokeStyle = color;
      ctx.lineWidth = PALE_EDGE;
      ctx.beginPath();
      ctx.arc(0, 0, r - PALE_EDGE / 2, angle, next);
      ctx.stroke();
    }
    angle = next;
  }
  if (segments.length > 1) {
    ctx.strokeStyle = surface;
    ctx.lineWidth = 1.5;
    for (const { share } of segments) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
      ctx.stroke();
      angle += (share / total) * 2 * Math.PI;
    }
  }
  if (label) {
    if (ring) disc(r - RING, state === 'selected' ? ink : surface);
    else if (state === 'selected') disc(r, ink);
    ctx.fillStyle = ring && state !== 'selected' ? ink : surface;
    ctx.font = `600 12px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, 0, 4.2);
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Shows which way a path goes. Points up; the map turns it. */
export function drawArrow(color: string, surface: string, ratio: number): ImageData | null {
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * ratio;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(ratio, ratio);
  ctx.beginPath();
  ctx.moveTo(8, 2);
  ctx.lineTo(13.5, 13);
  ctx.lineTo(8, 10.5);
  ctx.lineTo(2.5, 13);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = surface;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
