import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { PhotoNotFoundError, readPhoto } from '@/lib/photos/service';

/** The image itself, for <img src>. `?size=thumb` is the 320px square crop. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { ctx, familyDb, centralDb } = await withAuth('tree:view', request);
    const { id } = await params;
    const size = new URL(request.url).searchParams.get('size') === 'thumb' ? 'thumb' : 'full';
    const { bytes, mimeType } = await readPhoto(familyDb, id, size, {
      role: ctx.role,
      familyId: ctx.familyId,
      centralDb,
    });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': mimeType,
        'X-Content-Type-Options': 'nosniff',
        // The bytes of an id never change. `private`: only this browser may keep
        // them, and only for an hour, so a lost role stops showing them soon.
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (error) {
    if (error instanceof PhotoNotFoundError) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return handleAuthError(error);
  }
}
