// No workspace imports, so `node --test` can load it on Node's type stripping.
import sharp, { type OutputInfo } from 'sharp';

import { createHash } from 'node:crypto';

/**
 * The master's longest side. Comfortably above what the image embedder reads (about 0.5MP), so its
 * limit can rise later without copying everything again, and big enough to view.
 */
export const MASTER_MAX_SIDE = 2048;
/** The thumbnail's longest side, for a results grid. */
export const THUMB_MAX_SIDE = 384;
/** Sources over this many pixels aren't decoded (a small file can claim a huge size). */
export const MAX_SOURCE_PIXELS = 100_000_000;

/** The source isn't an image sharp can read, or is too big to: copying it again won't help. */
export class ImageDecodeError extends Error {
  override readonly name = 'ImageDecodeError';
}

export type NormalizedImage = {
  /** WebP, at most MASTER_MAX_SIDE on its longest side. */
  master: Buffer;
  /** WebP, at most THUMB_MAX_SIDE on its longest side. */
  thumb: Buffer;
  /** Hex SHA-256 of `master`: what its embedding is of. */
  masterSha256: string;
  width: number;
  height: number;
};

/**
 * Makes the copies of an image that are kept: upright (by its EXIF orientation), the first frame
 * of an animation, transparency laid over white (as the image model's reference implementation
 * reads images), scaled down but never up.
 */
export async function normalizeImage(source: Buffer): Promise<NormalizedImage> {
  let master: { data: Buffer; info: OutputInfo };
  try {
    master = await sharp(source, {
      animated: false,
      limitInputPixels: MAX_SOURCE_PIXELS,
      // Phone and chat images are often slightly truncated; only refuse what can't be read at all.
      failOn: 'error',
    })
      .rotate()
      .resize(MASTER_MAX_SIDE, MASTER_MAX_SIDE, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw new ImageDecodeError(
      `Couldn't read the image: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const thumb = await sharp(master.data)
    .resize(THUMB_MAX_SIDE, THUMB_MAX_SIDE, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .toBuffer();
  return {
    master: master.data,
    thumb,
    masterSha256: createHash('sha256').update(master.data).digest('hex'),
    width: master.info.width,
    height: master.info.height,
  };
}
