import { createHash } from 'node:crypto';
import { cacheLife, cacheTag } from 'next/cache';
import { eq } from 'drizzle-orm';
import { treeLayouts } from '@ancstra/db';
import { getFamilyDb } from '../db';
import type { TreeData } from '@ancstra/shared';
import { getRuledOutPeople, getTreeData, getProposedRelationshipsForTree } from '../queries';
import {
  computePhoneTreeLayout,
  PHONE_LAYOUT_MIN_PERSONS,
  type PhoneTreeLayout,
} from '../tree/phone-layout';

// ---------------------------------------------------------------------------
// Cached: full tree data (tree profile — 30min revalidate, remote cache)
// ---------------------------------------------------------------------------
export async function getCachedTreeData(dbFilename: string) {
  'use cache: remote';
  cacheLife('tree');
  cacheTag('tree-data', 'persons');

  const db = await getFamilyDb(dbFilename);
  return getTreeData(db);
}

// ---------------------------------------------------------------------------
// Cached: default tree layout (positions snapshot — short-lived, remote cache)
//
// Fetched server-side alongside getCachedTreeData so the canvas's first paint
// already has the user's saved positions. Without this preload the canvas
// renders a fresh dagre auto-layout, then snaps to the saved layout once the
// client-side fetch resolves — visible as nodes "moving for no reason".
// ---------------------------------------------------------------------------
export type DefaultTreeLayout = {
  id: string;
  name: string;
  layoutData: string;
};

export async function getCachedDefaultLayout(
  dbFilename: string,
): Promise<DefaultTreeLayout | null> {
  'use cache: remote';
  cacheLife('tree');
  cacheTag('tree-layouts');

  const db = await getFamilyDb(dbFilename);
  const [row] = await db
    .select({
      id: treeLayouts.id,
      name: treeLayouts.name,
      layoutData: treeLayouts.layoutData,
    })
    .from(treeLayouts)
    .where(eq(treeLayouts.isDefault, true))
    .limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Cached: pending proposed relationships (canvas overlay)
//
// Same cache profile as tree-data — both move together when the user
// validates/rejects a proposal or when AI tools insert new ones.
// ---------------------------------------------------------------------------
export async function getCachedProposedRelationships(dbFilename: string) {
  'use cache: remote';
  cacheLife('tree');
  cacheTag('tree-proposed-relationships', 'tree-data');

  const db = await getFamilyDb(dbFilename);
  return getProposedRelationshipsForTree(db);
}

// ---------------------------------------------------------------------------
// Cached: people marked as not ours. They are not in the tree data; the
// Unconfirmed tab lists them so that the decision can be taken back.
// ---------------------------------------------------------------------------
export async function getCachedRuledOutPeople(dbFilename: string) {
  'use cache: remote';
  cacheLife('tree');
  cacheTag('tree-data', 'persons');

  const db = await getFamilyDb(dbFilename);
  return getRuledOutPeople(db);
}

// ---------------------------------------------------------------------------
// Cached: phone canvas layout (tree profile, remote cache)
//
// Laying out a few thousand people costs a slow phone a few hundred ms of
// main-thread time. Phones always use the same compact, genealogically ordered layout,
// so the server computes it once per tree version and the page streams it to
// phones. Same tags as tree-data, so edits invalidate both together; the
// fingerprint guards the window where one entry has refreshed and the other
// hasn't.
// ---------------------------------------------------------------------------
export function treeLayoutFingerprint(data: TreeData): string {
  return createHash('sha1').update(JSON.stringify(data)).digest('base64url');
}

export async function getCachedPhoneTreeLayout(
  dbFilename: string,
): Promise<PhoneTreeLayout | null> {
  'use cache: remote';
  cacheLife('tree');
  cacheTag('tree-data', 'persons');

  const data = await getCachedTreeData(dbFilename);
  if (data.persons.length < PHONE_LAYOUT_MIN_PERSONS) return null;
  return computePhoneTreeLayout(data, treeLayoutFingerprint(data));
}
