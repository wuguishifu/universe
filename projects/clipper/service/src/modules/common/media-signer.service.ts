import { Injectable } from '@nestjs/common';

import { InjectS3, S3Service } from '@libs/nest-s3';

import { PUBLIC_S3_STORE } from '../../config/environment';

/**
 * Cuts' media goes to browsers and link previews as presigned GETs against the public S3 endpoint,
 * so it never passes through the service. Each URL is signed as of the start of its signing window
 * and lasts two windows, so it's valid for at least a whole window after it's handed out, and every
 * URL for an object is the same all through a window, so browsers and previews cache the media.
 */
export const SIGNING_WINDOW_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class MediaSigner {
  constructor(
    @InjectS3(PUBLIC_S3_STORE) private readonly publicS3: S3Service,
  ) {}

  async sign(
    object: { bucket: string; key: string },
    now = Date.now(),
  ): Promise<string> {
    return await this.publicS3.getSignedUrl(object, {
      inline: true,
      signingDate: new Date(windowStart(now)),
      expiresInSeconds: (2 * SIGNING_WINDOW_MS) / 1000,
    });
  }

  /**
   * A URL that saves the object as `filename` rather than playing it. It's opened as soon as it's
   * handed out, so it needn't be cached, and lasts only long enough to start the download.
   */
  async signDownload(
    object: { bucket: string; key: string },
    filename: string,
  ): Promise<string> {
    return await this.publicS3.getSignedUrl(object, {
      inline: false,
      filename,
      expiresInSeconds: DOWNLOAD_URL_TTL_SEC,
    });
  }
}

const DOWNLOAD_URL_TTL_SEC = 15 * 60;

function windowStart(now: number): number {
  return Math.floor(now / SIGNING_WINDOW_MS) * SIGNING_WINDOW_MS;
}

/**
 * Whole seconds until the next window. A URL signed in this one stays valid a whole window past
 * then, so a response holding one can be cached this long. Never 0, which some caches read as
 * "don't cache".
 */
export function secondsLeftInWindow(now: number): number {
  return Math.max(
    1,
    Math.floor((windowStart(now) + SIGNING_WINDOW_MS - now) / 1000),
  );
}
