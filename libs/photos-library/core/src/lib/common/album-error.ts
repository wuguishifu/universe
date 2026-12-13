import { HttpException } from '@nestjs/common';

import type { AlbumError } from '@libs/photos-library-contracts';

/**
 * An answer the app can act on, by `code` (see `albumErrorSchema`): Nest sends its body as is.
 * Only use statuses the route's contract lists.
 */
export class AlbumApiError extends HttpException {
  constructor(
    status: 400 | 403 | 404 | 409 | 413 | 429,
    code: string,
    message: string,
    extra: Omit<AlbumError, 'code' | 'message'> = {},
  ) {
    super({ code, message, ...extra } satisfies AlbumError, status);
  }
}
