import { Injectable } from '@nestjs/common';

import { InjectS3, S3Service } from '@libs/nest-s3';
import type { SignedMedia } from '@libs/photos-library-contracts';

import { PHOTOS_LIBRARY_PUBLIC_S3_STORE } from '../config';

/**
 * The album's media goes to browsers as presigned GETs against the public S3 endpoint, so it never
 * passes through the service. Each URL is signed as of the start of its signing window and lasts
 * two windows, so it's valid for at least a whole window after it's handed out, and every URL for
 * an object is the same all through a window, so browsers cache the media.
 */
export const SIGNING_WINDOW_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class MediaSigner {
  constructor(
    @InjectS3(PHOTOS_LIBRARY_PUBLIC_S3_STORE)
    private readonly publicS3: S3Service,
  ) {}

  /** A URL that shows the object. */
  async sign(object: { bucket: string; key: string }): Promise<string> {
    return await this.publicS3.getSignedUrl(object, {
      inline: true,
      signingDate: new Date(windowStart(Date.now())),
      expiresInSeconds: (2 * SIGNING_WINDOW_MS) / 1000,
    });
  }

  /**
   * A URL that saves the object as `filename`. The store may ignore the name it asks for, so
   * originals also carry their own Content-Disposition.
   */
  async signDownload(
    object: { bucket: string; key: string },
    filename: string,
  ): Promise<string> {
    return await this.publicS3.getSignedUrl(object, {
      inline: false,
      filename,
      signingDate: new Date(windowStart(Date.now())),
      expiresInSeconds: (2 * SIGNING_WINDOW_MS) / 1000,
    });
  }

  /** A derivative as the API has it, or null for one the item doesn't have. */
  async media(
    derivative:
      | {
          bucket: string;
          key: string;
          width: number | null;
          height: number | null;
          durationMs: number | null;
        }
      | null
      | undefined,
  ): Promise<SignedMedia | null> {
    if (!derivative) return null;
    const { width, height, durationMs } = derivative;
    return {
      url: await this.sign(derivative),
      ...(width === null ? {} : { width }),
      ...(height === null ? {} : { height }),
      ...(durationMs === null ? {} : { durationMs }),
    };
  }
}

function windowStart(now: number): number {
  return Math.floor(now / SIGNING_WINDOW_MS) * SIGNING_WINDOW_MS;
}
