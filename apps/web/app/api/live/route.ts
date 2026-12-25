import { withAuthAndExperimental, handleAuthError } from '@/lib/auth/api-guard';
import { isShuttingDown } from '@/lib/live/bus';
import { liveStream } from '@/lib/live/stream';

/** Server-sent events: tells the browser when the family's tree, layouts or groups change. */
export async function GET(request: Request) {
  // Make the browser try again on a new connection, which reaches the next server.
  if (isShuttingDown()) return new Response(null, { status: 503, headers: { Connection: 'close' } });
  try {
    const { ctx } = await withAuthAndExperimental('tree:view', 'liveEditing', request);
    const params = new URL(request.url).searchParams;
    const body = liveStream({
      familyId: ctx.familyId,
      client: params.get('client'),
      // The browser sends the header when it reconnects by itself.
      cursor: request.headers.get('last-event-id') ?? params.get('cursor'),
      signal: request.signal,
    });
    return new Response(body, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        // `no-transform` keeps Next from compressing the stream, which would hold messages back.
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error) {
    return handleAuthError(error);
  }
}
