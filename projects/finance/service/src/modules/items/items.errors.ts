import type { Logger } from '@nestjs/common';

import type { ErrorBody } from '@projects/finance-contracts';

import { formatPlaidError, plaidErrorBody } from '../plaid/plaid.service';

export type ErrorStatus = 400 | 401 | 404 | 409 | 502;

/** An error with a response for the web app. Anything else becomes a 500. */
export class ItemsError extends Error {
  constructor(
    public readonly status: ErrorStatus,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }

  toResponse(): { status: ErrorStatus; body: ErrorBody } {
    return {
      status: this.status,
      body: { message: this.message, code: this.code },
    };
  }
}

/** Turns the errors Plaid throws on purpose into ItemsErrors; rethrows the rest. */
export function toItemsError(error: unknown): ItemsError {
  if (error instanceof ItemsError) return error;

  // Plaid's error_message is meant for developers and is safe to pass on; the rest of the error
  // isn't (see formatPlaidError).
  const plaid = plaidErrorBody(error);
  if (plaid) return new ItemsError(502, plaid.error_code, plaid.error_message);

  throw error;
}

/** Runs a route's `handler`, turning expected store and Plaid errors into responses. */
export async function respond<T>(
  logger: Logger,
  route: string,
  handler: () => Promise<T>,
) {
  try {
    return await handler();
  } catch (error) {
    // Never the error itself: a Plaid error carries the request's headers, secret included.
    logger.error(`${route} failed: ${formatPlaidError(error)}`);
    return toItemsError(error).toResponse();
  }
}
