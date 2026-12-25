import { NextResponse } from 'next/server';
import { isTicket, showMotion } from '@/lib/live/presence';
import { LIVE_TICKET_HEADER } from '@/lib/live/protocol';
import { motionSchema } from '@/lib/validation';

/**
 * A tab says where its pointer is, which part of the canvas it shows and which
 * cards are being dragged. The proxy doesn't run here (see `config` in
 * proxy.ts). The ticket stands for the checks `GET /api/live` made when it
 * opened the stream, and stops working when that stream ends.
 */
export async function POST(request: Request) {
  const ticket = request.headers.get(LIVE_TICKET_HEADER);
  // Before the body is read: anyone can reach this route.
  if (!ticket || !isTicket(ticket)) return NextResponse.json({ error: 'No open stream' }, { status: 409 });
  const parsed = motionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid motion' }, { status: 400 });
  showMotion(ticket, parsed.data);
  return new Response(null, { status: 204 });
}
