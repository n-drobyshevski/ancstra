import { Suspense } from 'react';
import Link from 'next/link';
import { headers } from 'next/headers';
import { userAgent } from 'next/server';
import type { SearchParams } from 'nuqs/server';
import {
  getCachedTreeData,
  getCachedDefaultLayout,
  getCachedProposedRelationships,
  getCachedPhoneTreeLayout,
  getCachedRuledOutPeople,
  treeLayoutFingerprint,
} from '@/lib/cache/tree';
import { PHONE_LAYOUT_MIN_PERSONS, type PhoneTreeLayout } from '@/lib/tree/phone-layout';
import { getCachedTreeTableRows } from '@/lib/cache/tree-table';
import { getCachedTreeYearBounds } from '@/lib/cache/person';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getCentralDb } from '@/lib/db-singleton';
import { currentCursor } from '@/lib/live/bus';
import { isLiveEditingOn } from '@/lib/live/family-setting';
import { treeTableCache } from '@/lib/tree/search-params';
import { TreeCanvasSkeleton } from '@/components/skeletons/tree-canvas-skeleton';
import { TreeTableSkeleton } from '@/components/skeletons/tree-table-skeleton';
import { TreeFanSkeleton } from '@/components/skeletons/tree-fan-skeleton';
import { withSpan } from '@ancstra/shared/perf';
import { TreePageClient } from '@/components/tree/tree-page-client';


// Static shell — no top-level awaits. Auth + view-specific data resolve
// inside the Suspense boundary so the page HTML can be prerendered and
// shipped from the edge while the canvas/table streams in.
export default function TreePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <Suspense fallback={<ViewFallback searchParams={searchParams} />}>
      <TreePageContent searchParams={searchParams} />
    </Suspense>
  );
}

// Picks the right skeleton based on the requested view so the shell doesn't
// shift when data lands. Reads searchParams without awaiting any DB calls.
async function ViewFallback({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const view = sp.view === 'table' ? 'table' : 'canvas';
  if (view === 'table' || sp.chart === 'unconfirmed') return <TreeTableSkeleton />;
  return sp.chart === 'fan' ? <TreeFanSkeleton /> : <TreeCanvasSkeleton />;
}

async function TreePageContent({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const view = sp.view === 'table' ? 'table' : 'canvas';
  const focus = typeof sp.focus === 'string' ? sp.focus : undefined;

  // Lens-aware: a user lensed below tree:view (currently impossible since all
  // roles hold it, but defensive against future permission changes) gets
  // redirected with a toast instead of a blank page.
  const authContext = await requirePagePermission('tree:view');
  // Before the data is read: a change in between then counts as missed, and the page loads it.
  const liveCursor = currentCursor(authContext.familyId);
  const readLiveEditing = async () => isLiveEditingOn(await getCentralDb(), authContext.familyId);

  if (view === 'table') {
    const filters = await treeTableCache.parse(searchParams);
    const [data, yearBounds, liveEditing] = await withSpan('page.tree.load', async () => {
      return Promise.all([
        getCachedTreeTableRows(authContext.dbFilename, filters),
        getCachedTreeYearBounds(authContext.dbFilename),
        readLiveEditing(),
      ]);
    }, { view: 'table' });
    const fetchedSoFar = (filters.page - 1) * filters.size + data.items.length;
    const hasMore = fetchedSoFar < data.total;

    if (data.total === 0) {
      return (
        <div className="flex h-full items-center justify-center">
          <div className="text-center space-y-4">
            <h2 className="text-lg font-medium">No persons in your tree yet</h2>
            <p className="text-sm text-muted-foreground">
              Add your first person to start building your family tree.
            </p>
            <Link
              href="/persons/new"
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              Add First Person
            </Link>
          </div>
        </div>
      );
    }

    return (
      <TreePageClient
        viewData={{
          kind: 'table',
          rows: data.items,
          total: data.total,
          relationships: data.relationships,
          hasMore,
          yearBounds,
          unlinkedCount: data.unlinkedCount,
        }}
        liveEditing={liveEditing}
        liveCursor={liveCursor}
        focusPersonId={focus}
      />
    );
  }

  const [treeData, defaultLayout, proposedRelationships, ruledOut, liveEditing] = await withSpan('page.tree.load', async () => {
    return Promise.all([
      getCachedTreeData(authContext.dbFilename),
      getCachedDefaultLayout(authContext.dbFilename),
      getCachedProposedRelationships(authContext.dbFilename),
      getCachedRuledOutPeople(authContext.dbFilename),
      readLiveEditing(),
    ]);
  }, { view: 'canvas' });

  if (treeData.persons.length === 0) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-center space-y-4">
          <h2 className="text-lg font-medium">No persons in your tree yet</h2>
          <p className="text-sm text-muted-foreground">
            Add your first person to start building your family tree.
          </p>
          <Link
            href="/persons/new"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Add First Person
          </Link>
        </div>
      </div>
    );
  }

  // Phones get the canvas layout computed on the server (see
  // getCachedPhoneTreeLayout). Not awaited: the promise streams in after the
  // tree data, and the phone canvas keeps its skeleton until it lands. A
  // layout for a different tree version, or a failure, resolves to null and
  // the phone computes the layout itself.
  const { device } = userAgent({ headers: await headers() });
  let phoneLayout: Promise<PhoneTreeLayout | null> | null = null;
  if (device.type === 'mobile' && treeData.persons.length >= PHONE_LAYOUT_MIN_PERSONS) {
    phoneLayout = getCachedPhoneTreeLayout(authContext.dbFilename)
      .then((layout) =>
        layout && layout.fingerprint === treeLayoutFingerprint(treeData) ? layout : null,
      )
      .catch(() => null);
  }

  return (
    <TreePageClient
      viewData={{
        kind: 'canvas',
        treeData,
        defaultLayout,
        proposedRelationships,
        ruledOut,
        phoneLayout,
      }}
      liveEditing={liveEditing}
      liveCursor={liveCursor}
      focusPersonId={focus}
    />
  );
}
