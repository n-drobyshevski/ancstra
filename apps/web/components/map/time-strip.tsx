'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Slider } from 'radix-ui';
import type { Part } from '@/lib/map/coloring';
import type { Histogram } from '@/lib/map/histogram';
import { MAP_THEME_CLASS } from '@/lib/map/basemap';
import { cn } from '@/lib/utils';
import { barColor } from './swatch';

interface TimeStripProps {
  /** Every event the bars are about, whatever the filters say. */
  all: Histogram;
  /** For each bar, the events shown now, by part. */
  shown: readonly (readonly number[])[];
  parts: readonly Part[];
  bounds: { min: number; max: number };
  from: number | null;
  to: number | null;
  /** "42 of 87 events" */
  summary: string;
  /** Without it the strip only shows. */
  onChange?: (range: { from: number | null; to: number | null }, done: boolean) => void;
}

/** One or two events in a bar should not look like a peak. */
const FEW = 4;

/** Half a handle, so that the bars line up with the handles' centers. */
const INSET = 'inset-x-2.5';
const HANDLE = 20;

/** Years to write under the bars: round ones, four to seven of them. */
function ticks({ start, end }: Histogram): number[] {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find((s) => (end - start) / s <= 6) ?? 1000;
  const out: number[] = [];
  for (let y = Math.ceil(start / step) * step; y < end; y += step) out.push(y);
  return out;
}

/** When things happened. The bars are the filter: drag an edge to leave years out. */
export function TimeStrip({ all, shown, parts, bounds, from, to, summary, onChange }: TimeStripProps) {
  const t = useTranslations('map.years');
  /** The bar under the pointer. */
  const [bar, setBar] = useState<number | null>(null);
  const tallest = Math.max(...all.counts, FEW);
  const span = all.end - all.start;
  const years = [Math.max(from ?? bounds.min, bounds.min), Math.min(to ?? bounds.max, bounds.max)] as const;
  // The first bar can begin before the first event. The step off its edge goes past
  // that gap, or the arrow keys would never get out of it.
  const change = (done: boolean) => ([a, b]: number[]) => {
    const last = b! - 1;
    onChange?.({
      from: a! > bounds.min ? a! : from === null && a! > all.start ? Math.min(bounds.min + 1, years[1]) : null,
      to: last < bounds.max ? last : to === null && b! < all.end ? Math.max(bounds.max - 1, years[0]) : null,
    }, done);
  };

  return (
    <div
      role="group"
      aria-label={t('label')}
      className={cn(MAP_THEME_CLASS, 'flex h-14 shrink-0 items-stretch gap-2 border-t bg-card pr-2 pl-3 text-foreground md:h-[4.5rem] md:pl-4')}
    >
      <div className="flex w-[5.5rem] shrink-0 flex-col justify-center md:w-28">
        <p className="text-sm font-semibold tabular-nums">{years[0] === years[1] ? years[0] : `${years[0]}–${years[1]}`}</p>
        <p className="text-xs leading-tight text-muted-foreground tabular-nums">{summary}</p>
      </div>
      <div
        className="relative min-w-0 flex-1"
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse') return;
          const box = e.currentTarget.getBoundingClientRect();
          const i = Math.floor(((e.clientX - box.left - HANDLE / 2) / (box.width - HANDLE)) * all.counts.length);
          setBar(e.buttons === 0 && all.counts[i] ? i : null);
        }}
        onPointerLeave={() => setBar(null)}
      >
        {bar !== null && (
          <p
            aria-hidden
            className="pointer-events-none absolute bottom-full z-10 mb-1 w-max -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground tabular-nums shadow-md"
            style={{ left: `clamp(4.5rem, ${((bar + 0.5) / all.counts.length) * 100}%, calc(100% - 4.5rem))` }}
          >
            {t('bar', {
              years: all.size === 1 ? String(all.start + bar) : `${all.start + bar * all.size}–${all.start + (bar + 1) * all.size - 1}`,
              count: Math.round(shown[bar]!.reduce((sum, n) => sum + n, 0)),
            })}
          </p>
        )}
        <div className={`absolute ${INSET} top-1.5 bottom-4 flex items-end border-b border-border md:top-2.5`} aria-hidden>
          {all.counts.map((count, i) => (
            <div key={i} className="relative h-full flex-1">
              <div
                className="absolute inset-x-px bottom-0 rounded-t-[2px] bg-foreground/12"
                style={{ height: `${(count / tallest) * 100}%` }}
              />
              <div className="absolute inset-x-px bottom-0 flex h-full flex-col justify-end overflow-hidden rounded-t-[2px]">
                {shown[i]?.map((n, c) =>
                  n > 0 ? <div key={c} style={{ height: `${(n / tallest) * 100}%`, backgroundColor: barColor(parts[c]!) }} /> : null,
                )}
              </div>
            </div>
          ))}
        </div>
        <div className={`absolute ${INSET} bottom-0 h-4`} aria-hidden>
          {ticks(all).map((year) => (
            <span
              key={year}
              className="absolute text-[0.6875rem] leading-4 text-muted-foreground tabular-nums"
              style={{ left: `${((year - all.start) / span) * 100}%` }}
            >
              {year}
            </span>
          ))}
        </div>
        {onChange && bounds.min < bounds.max && (
          <Slider.Root
            className="absolute inset-x-0 top-1.5 bottom-4 cursor-pointer touch-none select-none md:top-2.5"
            min={all.start}
            max={all.end}
            step={1}
            minStepsBetweenThumbs={1}
            value={[from === null ? all.start : years[0], to === null ? all.end : years[1] + 1]}
            onValueChange={change(false)}
            onValueCommit={change(true)}
          >
            <Slider.Track className="absolute inset-0">
              <Slider.Range className="absolute inset-y-0 bg-primary/6" />
            </Slider.Track>
            {(['first', 'last'] as const).map((which, i) => (
              <Slider.Thumb
                key={which}
                aria-label={t(which)}
                aria-valuetext={String(years[i])}
                className="group relative flex h-9 w-5 cursor-ew-resize items-center justify-center outline-none before:absolute before:-inset-x-1.5 before:-inset-y-1 md:h-[2.875rem]"
              >
                <span className="absolute inset-y-0 w-0.5 bg-foreground" />
                <span className="relative h-5 w-2 rounded-[3px] border-2 border-foreground bg-card group-hover:bg-accent group-focus-visible:ring-3 group-focus-visible:ring-ring/60" />
              </Slider.Thumb>
            ))}
          </Slider.Root>
        )}
      </div>
    </div>
  );
}
