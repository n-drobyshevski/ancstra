'use client';

import { LiveUpdatesProvider } from './live-updates';
import { TreeLayout, type TreeViewData } from './tree-layout';

interface TreePageClientProps {
  viewData: TreeViewData;
  /** Live editing is on for the family. */
  liveEditing: boolean;
  /** Which changes `viewData` includes; see `currentCursor` in lib/live/bus. */
  liveCursor: string;
  focusPersonId?: string;
}

export function TreePageClient({ viewData, liveEditing, liveCursor, focusPersonId }: TreePageClientProps) {
  return (
    <LiveUpdatesProvider enabled={liveEditing} cursor={liveCursor}>
      <TreeLayout viewData={viewData} focusPersonId={focusPersonId} />
    </LiveUpdatesProvider>
  );
}
