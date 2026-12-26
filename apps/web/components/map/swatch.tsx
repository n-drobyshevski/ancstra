import type { CSSProperties } from 'react';
import type { Part } from '@/lib/map/coloring';
import { PALE } from '@/lib/map/pin-image';
import { cn } from '@/lib/utils';

const paler = (token: string, share: number) => `color-mix(in srgb, var(${token}) ${share * 100}%, var(--card))`;

/** A part of a bar can be a few pixels high, with no room for the edge that pins have. */
export const barColor = ({ token, pale }: Part): string => (pale ? paler(token, 0.4) : `var(${token})`);

/** As the pins look: solid, or pale with an edge in the full color. */
const pinStyle = ({ token, pale }: Part): CSSProperties =>
  pale
    ? { backgroundColor: paler(token, PALE), boxShadow: `inset 0 0 0 1.5px var(${token}), 0 0 0 1px white` }
    : { backgroundColor: `var(${token})`, boxShadow: '0 0 0 1px white' };

/** The color of a pin. `light`, because the map shows the light value in both themes. */
export function Swatch({ token, pale = false, square, className }: { token: string; pale?: boolean; square?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('light inline-block size-2.5 shrink-0', square ? 'rounded-[3px]' : 'rounded-full', className)}
      style={pinStyle({ token, pale })}
    />
  );
}
