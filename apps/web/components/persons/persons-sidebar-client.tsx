'use client';

import { PersonsSidebar } from './persons-sidebar';
import { useBelowMd } from '@/lib/device/form-factor';
import type { TreeYearBounds } from '@/lib/persons/year-bounds';

// Thin client wrapper around the desktop sidebar. Lives in its own Suspense
// boundary so it streams independently of the table — filter state itself
// is URL-derived (nuqs), so no shared provider is needed across the split.
export function PersonsSidebarClient({ yearBounds }: { yearBounds: TreeYearBounds }) {
  // Phones filter from the toolbar's drawer; don't render the hidden panel.
  if (useBelowMd() === true) return null;
  return (
    <div className="hidden md:block">
      <div className="rounded-md border bg-card sticky top-[calc(var(--app-chrome-h)+1rem)] max-h-[calc(100vh-var(--app-chrome-h)-2rem)] overflow-hidden flex flex-col">
        <PersonsSidebar yearBounds={yearBounds} />
      </div>
    </div>
  );
}
