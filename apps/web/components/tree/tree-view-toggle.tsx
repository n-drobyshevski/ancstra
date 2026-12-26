'use client';

import { useContext } from 'react';
import { useTranslations } from 'next-intl';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TreePendingTabContext, isUnconfirmedChart, type TreeChart } from './tree-view-switch';

interface TreeViewToggleProps {
  view: 'canvas' | 'table';
  onSetView: (v: 'canvas' | 'table') => void;
  /** Which chart the canvas view shows. With `onSetChart` the toggle offers
   *  Tree / Fan / List / Unconfirmed, as the phone bar does; without it,
   *  Canvas / Table. */
  chart?: TreeChart;
  onSetChart?: (c: TreeChart) => void;
}

export function TreeViewToggle({ view, onSetView, chart = 'tree', onSetChart }: TreeViewToggleProps) {
  const t = useTranslations('tree.viewToggle');
  const tViews = useTranslations('tree.mobileViews');
  // While a switch is loading, show the tab that was picked, not the one
  // still on screen.
  const pendingTab = useContext(TreePendingTabContext);

  if (onSetChart) {
    const tab = pendingTab ?? (view === 'table' ? 'list' : chart);
    const value = isUnconfirmedChart(tab) ? 'unconfirmed' : tab;
    return (
      <Tabs
        value={value}
        onValueChange={(v) => (v === 'list' ? onSetView('table') : onSetChart(v as TreeChart))}
        className="flex-row gap-0"
      >
        <TabsList className="h-7" aria-label={tViews('label')}>
          {(['tree', 'fan', 'list', 'unconfirmed'] as const).map((k) => (
            <TabsTrigger key={k} value={k} className="text-xs px-2.5 py-0.5">
              {tViews(k)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    );
  }

  const value = pendingTab ? (pendingTab === 'list' ? 'table' : 'canvas') : view;
  return (
    <Tabs
      value={value}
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
