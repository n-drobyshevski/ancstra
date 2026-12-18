'use client';

import { useTranslations } from 'next-intl';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export type TreeChart = 'tree' | 'fan';

interface TreeViewToggleProps {
  view: 'canvas' | 'table';
  onSetView: (v: 'canvas' | 'table') => void;
  /** Which chart the canvas view shows. With `onSetChart` the toggle offers
   *  Tree / Fan / List, as the phone bar does; without it, Canvas / Table. */
  chart?: TreeChart;
  onSetChart?: (c: TreeChart) => void;
}

export function TreeViewToggle({ view, onSetView, chart = 'tree', onSetChart }: TreeViewToggleProps) {
  const t = useTranslations('tree.viewToggle');
  const tViews = useTranslations('tree.mobileViews');

  if (onSetChart) {
    const value = view === 'table' ? 'list' : chart;
    return (
      <Tabs
        value={value}
        onValueChange={(v) => (v === 'list' ? onSetView('table') : onSetChart(v as TreeChart))}
        className="flex-row gap-0"
      >
        <TabsList className="h-7" aria-label={tViews('label')}>
          {(['tree', 'fan', 'list'] as const).map((k) => (
            <TabsTrigger key={k} value={k} className="text-xs px-3 py-0.5">
              {tViews(k)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    );
  }

  return (
    <Tabs
      value={view}
      onValueChange={(v) => onSetView(v as 'canvas' | 'table')}
      className="flex-row gap-0"
    >
      <TabsList className="h-7">
        <TabsTrigger value="canvas" className="text-xs px-3 py-0.5">
          {t('canvas')}
        </TabsTrigger>
        <TabsTrigger value="table" className="text-xs px-3 py-0.5">
          {t('table')}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
