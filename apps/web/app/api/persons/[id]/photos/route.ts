import { NextResponse } from 'next/server';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import { photosChanged } from '@/lib/live/changed';
import { MAX_UPLOAD_BYTES } from '@/lib/photos/constants';
import { processPhoto, UnreadablePhotoError } from '@/lib/photos/process';
import { addPhoto, findPersonName } from '@/lib/photos/service';

/** Room for the multipart boundaries and headers around the file itself. */
const FORM_OVERHEAD_BYTES = 16 * 1024;

const tooLarge = () =>
  NextResponse.json({ error: 'The photo is larger than 4 MB', code: 'too_large' }, { status: 413 });

/** Add one photo to a person. Multipart form with a single `file` field. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { ctx, familyDb, centralDb } = await withAuth('media:upload', request);
    const { id } = await params;

    // Refuse by the declared size first, before the body is read into memory.
    if (Number(request.headers.get('content-length')) > MAX_UPLOAD_BYTES + FORM_OVERHEAD_BYTES) return tooLarge();

    const file = await request.formData().then((form) => form.get('file'), () => null);
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: 'No file in the request', code: 'no_file' }, { status: 400 });
    }
    if (file.size > MAX_UPLOAD_BYTES) return tooLarge();

    const name = await findPersonName(familyDb, id);
    if (name === null) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const processed = await processPhoto(Buffer.from(await file.arrayBuffer()));
    const photo = await addPhoto(familyDb, id, processed, {
      fileName: file.name.slice(0, 255),
      userId: ctx.userId,
    });

    photosChanged(ctx.familyId);
    await logAndInvalidate(centralDb, ctx, {
      action: 'media_uploaded',
      entityType: 'person',
      entityId: id,
      summary: `Added a photo of ${name || 'a person'}`,
    });
    return NextResponse.json(photo, { status: 201 });
  } catch (error) {
    if (error instanceof UnreadablePhotoError) {
      return NextResponse.json({ error: error.message, code: 'unreadable' }, { status: 415 });
    }
    return handleAuthError(error);
  }
}
