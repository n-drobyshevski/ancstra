import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { hasPermission } from '@ancstra/auth';
import { centralSchema } from '@ancstra/db';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { isShuttingDown } from '@/lib/live/bus';
import { isLiveEditingOn } from '@/lib/live/family-setting';
import { liveStream } from '@/lib/live/stream';
import { MAX_CLIENT_NAME } from '@/lib/validation';

/**
 * Server-sent events: tells the browser when the family's tree, layouts or
 * groups change, who else has the tree open, and what they are doing there.
 */
export async function GET(request: Request) {
  // Make the browser try again on a new connection, which reaches the next server.
  if (isShuttingDown()) return new Response(null, { status: 503, headers: { Connection: 'close' } });
  try {
    const { ctx, centralDb } = await withAuth('tree:view', request);
    if (!(await isLiveEditingOn(centralDb, ctx.familyId))) {
      return NextResponse.json({ error: 'Live editing is off for this family' }, { status: 403 });
    }
    const { users } = centralSchema;
    const user = await centralDb.select({ id: users.id, name: users.name, avatarUrl: users.avatarUrl })
      .from(users).where(eq(users.id, ctx.userId)).get();
    if (!user) return new Response(null, { status: 401 });
    const params = new URL(request.url).searchParams;
    const body = liveStream({
      familyId: ctx.familyId,
      user,
      client: params.get('client')?.slice(0, MAX_CLIENT_NAME) ?? null,
      // The browser sends the header when it reconnects by itself.
      cursor: request.headers.get('last-event-id') ?? params.get('cursor'),
      movesCards: hasPermission(ctx.role, 'person:edit'),
      signal: request.signal,
    });
    return new Response(body, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        // `no-transform` keeps Next from compressing the stream, which would hold messages back.
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
        // Otherwise a server that is shutting down waits for the connection to be used again.
        Connection: 'close',
      },
    });
  } catch (error) {
    return handleAuthError(error);
  }
}
