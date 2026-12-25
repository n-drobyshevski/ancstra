'use client';

import { LiveUpdatesProvider } from './live-updates';
import { TreeLayout, type TreeViewData } from './tree-layout';

interface TreePageClientProps {
  viewData: TreeViewData;
  /** Which changes `viewData` includes; see `currentCursor` in lib/live/bus. */
  liveCursor: string;
  focusPersonId?: string;
}

export function TreePageClient({ viewData, liveCursor, focusPersonId }: TreePageClientProps) {
  return (
    <LiveUpdatesProvider cursor={liveCursor}>
      <TreeLayout viewData={viewData} focusPersonId={focusPersonId} />
    </LiveUpdatesProvider>
  );
}
