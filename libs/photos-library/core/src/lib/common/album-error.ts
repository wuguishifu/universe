import { HttpException } from '@nestjs/common';

/**
 * An answer the app can act on, by `code`. Only use codes and statuses the route's contract declares
 * in its `errors`. oRPC sends it as an error with that code, and `data` as the error's `data`
 * (`createOrpcModule` in @libs/nest-orpc).
 */
export class AlbumApiError extends HttpException {
  constructor(
    status: 400 | 403 | 404 | 409 | 413 | 429,
    code: string,
    message: string,
    data: Record<string, unknown> = {},
  ) {
    super({ code, message, ...data }, status);
  }
}
