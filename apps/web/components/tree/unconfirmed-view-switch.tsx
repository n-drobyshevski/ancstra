'use client';

import { useContext } from 'react';
import { useTranslations } from 'next-intl';
import { List, Network } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { TreePendingTabContext, isUnconfirmedChart, type TreeChart } from './tree-view-switch';

const MODES = [
  { chart: 'unconfirmed', label: 'asList', Icon: List },
  { chart: 'unconfirmed-graph', label: 'asGraph', Icon: Network },
] as const;

/** Unconfirmed people as a list or drawn as a tree. Phones get a row of its own, with 44px targets. */
export function UnconfirmedViewSwitch({ chart, onSetChart, mobile = false }: {
  chart: TreeChart;
  onSetChart: (c: TreeChart) => void;
  mobile?: boolean;
}) {
  const t = useTranslations('tree.unconfirmed.view');
  // Move at the click, not when the other view has loaded.
  const pending = useContext(TreePendingTabContext);
  const value = pending !== null && isUnconfirmedChart(pending) ? pending : chart;
  const tabs = (
    <Tabs value={value} onValueChange={(v) => onSetChart(v as TreeChart)} className={cn('flex-row gap-0', mobile && 'w-full')}>
      <TabsList className={mobile ? 'h-auto! w-full' : 'h-7'} aria-label={t('label')}>
        {MODES.map(({ chart: mode, label, Icon }) => (
          <TabsTrigger key={mode} value={mode} className={mobile ? 'h-11 text-sm' : 'px-2.5 py-0.5 text-xs'} title={mobile ? undefined : t(label)}>
            <Icon className={mobile ? 'size-4!' : 'size-3.5!'} aria-hidden />
            {/* Room runs out in the canvas toolbar when the details panel is open. */}
            <span className={mobile ? undefined : '@max-5xl/toolbar:sr-only'}>{t(label)}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
  return mobile ? <div className="shrink-0 border-b border-border bg-background px-2 py-1">{tabs}</div> : tabs;
}
