'use client';

import { useMemo } from 'react';
import { useStore, type Node } from '@xyflow/react';
import { useTranslations } from 'next-intl';

interface TreeGenerationRailProps {
  nodes: readonly Node[];
  /** Person id → generation relative to the home person (0 = home). */
  generations: ReadonlyMap<string, number>;
  homeName: string;
}

const transformSelector = (s: { transform: [number, number, number] }) => s.transform;

/**
 * Generation labels pinned to the left edge of the canvas, each level with
 * the median height of that generation's cards. Tells the reader which row
 * is grandparents vs great-grandparents without counting lines.
 */
export function TreeGenerationRail({ nodes, generations, homeName }: TreeGenerationRailProps) {
  const t = useTranslations('tree.generations');
  const [, ty, zoom] = useStore(transformSelector);

  const rows = useMemo(() => {
    const ys = new Map<number, number[]>();
    for (const n of nodes) {
      if (n.type !== 'person' || n.hidden) continue;
      const g = generations.get(n.id);
      if (g === undefined) continue;
      const h = n.measured?.height ?? 70;
      const list = ys.get(g) ?? [];
      list.push(n.position.y + h / 2);
      ys.set(g, list);
    }
    return [...ys.entries()].map(([gen, list]) => {
      const sorted = list.sort((a, b) => a - b);
      return { gen, y: sorted[Math.floor(sorted.length / 2)] };
    });
  }, [nodes, generations]);

  // Below this zoom the cards are unreadable anyway; labels would only add noise.
  if (zoom < 0.25 || rows.length < 2) return null;

  const label = (gen: number): string => {
    if (gen === 0) return homeName;
    if (gen === -1) return t('parents');
    if (gen === -2) return t('grandparents');
    if (gen === -3) return t('greatGrandparents');
    if (gen < -3) return t('nthGreatGrandparents', { n: -gen - 2 });
    if (gen === 1) return t('children');
    if (gen === 2) return t('grandchildren');
    if (gen === 3) return t('greatGrandchildren');
    return t('nthGreatGrandchildren', { n: gen - 2 });
  };

  return (
    <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-[4] w-0">
      {rows.map(({ gen, y }) => (
        <div
          key={gen}
          className="absolute left-2 -translate-y-1/2 whitespace-nowrap rounded-sm bg-background/85 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground"
          style={{ top: y * zoom + ty }}
        >
          {label(gen)}
        </div>
      ))}
    </div>
  );
}
