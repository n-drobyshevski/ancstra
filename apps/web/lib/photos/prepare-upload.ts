import { MAX_PHOTO_EDGE, MAX_UPLOAD_BYTES } from './constants';

export class PhotoTooLargeError extends Error {
  constructor() {
    super('Photo too large');
    this.name = 'PhotoTooLargeError';
  }
}

/**
 * Shrink a photo in the browser when it is over the upload limit or larger than
 * what we store; phone photos usually are both. Other files go up untouched.
 *
 * Some browsers can't decode a TIFF, but the server can, so a file this browser
 * can't open is still sent as it is when it fits.
 */
export async function prepareUpload(file: File): Promise<Blob> {
  const fits = file.size <= MAX_UPLOAD_BYTES;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    if (fits) return file;
    throw new PhotoTooLargeError();
  }
  try {
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && fits) return file;

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (context) {
      // JPEG has no transparency: without this, see-through areas turn black.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const shrunk = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (shrunk && shrunk.size <= MAX_UPLOAD_BYTES) return shrunk;
    }
    if (fits) return file;
    throw new PhotoTooLargeError();
  } finally {
    bitmap.close();
  }
}
