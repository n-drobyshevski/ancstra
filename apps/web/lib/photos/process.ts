import sharp from 'sharp';
import { MAX_PHOTO_EDGE } from './constants';

const THUMB_EDGE = 320;
const MAX_INPUT_PIXELS = 100_000_000;
const READABLE_FORMATS = ['jpeg', 'png', 'webp', 'tiff'];

export interface ProcessedPhoto {
  mimeType: 'image/webp';
  width: number;
  height: number;
  full: Buffer;
  thumb: Buffer;
}

export class UnreadablePhotoError extends Error {
  constructor() {
    super('Not a readable photo. Use JPEG, PNG, WebP or TIFF.');
    this.name = 'UnreadablePhotoError';
  }
}

/**
 * Turn an uploaded file into the two images we store. Everything is re-encoded,
 * so what is served later is always an image we made ourselves, and the
 * original's metadata (including where a phone took the picture) is dropped.
 */
export async function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  // The uploaded name and content type prove nothing: go by what the bytes are.
  const source = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, autoOrient: true });
  try {
    const { format } = await source.metadata();
    if (!format || !READABLE_FORMATS.includes(format)) throw new UnreadablePhotoError();

    const [full, thumb] = await Promise.all([
      source
        .clone()
        .resize({ width: MAX_PHOTO_EDGE, height: MAX_PHOTO_EDGE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true }),
      source
        .clone()
        // 'attention' keeps faces in the square crop better than the centre does.
        .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'cover', position: sharp.strategy.attention })
        .webp({ quality: 75 })
        .toBuffer(),
    ]);
    return { mimeType: 'image/webp', width: full.info.width, height: full.info.height, full: full.data, thumb };
  } catch (err) {
    if (err instanceof UnreadablePhotoError) throw err;
    throw new UnreadablePhotoError();
  }
}
