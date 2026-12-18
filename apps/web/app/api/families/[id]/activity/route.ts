import { NextResponse } from 'next/server';
import { requireAuthContext } from '@/lib/auth/context';
import { requirePermission, getActivityFeed } from '@ancstra/auth';
import { createCentralDb } from '@ancstra/db';
import { users } from '@ancstra/db/central-schema';
import { inArray } from 'drizzle-orm';
import {
  getActivityVisibility,
  filterEntriesByVisibility,
} from '@/lib/activity-visibility';
import { redactActivityForRole } from '@/lib/activity-redaction';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function parseLimit(raw: string | null): number {
  const n = raw ? parseInt(raw, 10) : DEFAULT_LIMIT;
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await params; // discard — familyId comes from the auth context, never from the URL
  const ctx = await requireAuthContext(request);
  requirePermission(ctx.role, 'activity:view');

  const visibility = getActivityVisibility(ctx.role);

  const centralDb = createCentralDb();
  const url = new URL(request.url);
  const cursor = url.searchParams.get('cursor') || undefined;
  const limit = parseLimit(url.searchParams.get('limit'));
  const userId = url.searchParams.get('userId') || undefined;
  const q = url.searchParams.get('q') || undefined;
  const since = url.searchParams.get('since') || undefined;
  const until = url.searchParams.get('until') || undefined;

  // The requested actions (`action=x` or `actions=x,y` for a category tab) are
  // intersected with the role's allowlist so the SQL filter never includes
  // something the role shouldn't see. If nothing requested survives, fall back
  // to the full allowlist (role-visible rows rather than a 403).
  const requested = [
    ...(url.searchParams.get('action') ? [url.searchParams.get('action')!] : []),
    ...(url.searchParams.get('actions')?.split(',') ?? []),
  ]
    .map((a) => a.trim())
    .filter((a) => visibility.allowedActions.has(a));
  const actions = requested.length > 0 ? requested : [...visibility.allowedActions];

  const feed = await getActivityFeed(centralDb, {
    familyId: ctx.familyId,
    cursor,
    limit,
    actions,
    userId,
    q,
    since,
    until,
  });

  // Defense-in-depth: `actions` already constrained the SQL; re-apply the JS
  // filter so a future code path bypassing `actions` cannot leak data. The
  // cursor stays the last *fetched* row, so dropped rows are never re-served
  // and nothing after them is skipped.
  const visible = filterEntriesByVisibility(feed.items, visibility);

  const uniqueUserIds = [...new Set(visible.map((item) => item.userId).filter(Boolean))];

  const [items, userRows] = await Promise.all([
    redactActivityForRole(visible, ctx.role, ctx.dbFilename),
    uniqueUserIds.length > 0
      ? centralDb
          .select({ id: users.id, name: users.name, avatarUrl: users.avatarUrl })
          .from(users)
          .where(inArray(users.id, uniqueUserIds))
          .all()
      : Promise.resolve([] as { id: string; name: string | null; avatarUrl: string | null }[]),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, { name: u.name, avatarUrl: u.avatarUrl }]));

  const enrichedItems = items.map((item) => {
    const resolved = item.userId ? userMap.get(item.userId) : undefined;
    return {
      ...item,
      userName: resolved?.name ?? 'Unknown',
      userAvatarUrl: resolved?.avatarUrl ?? null,
    };
  });

  return NextResponse.json({ items: enrichedItems, nextCursor: feed.nextCursor });
}
