/** Shared by the browser (before upload) and the server (on receipt). */

/** Largest request the upload route takes. Vercel functions reject bodies over 4.5 MB. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Longest edge of the stored photo, in pixels. */
export const MAX_PHOTO_EDGE = 2048;

export const MAX_CAPTION_LENGTH = 300;

/**
 * HEIC is left out on purpose: neither most browsers nor the server can decode
 * it. An iPhone converts to JPEG by itself when a page asks for these types.
 */
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/tiff';

export type PhotoSize = 'thumb' | 'full';

export function photoUrl(photoId: string, size: PhotoSize): string {
  return `/api/photos/${photoId}?size=${size}`;
}
