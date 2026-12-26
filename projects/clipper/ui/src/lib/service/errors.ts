import { ORPCError } from '@orpc/client';

/** Why a call to clipper-service didn't give what was asked for, as the UI tells it apart. */
export type ClipperServiceErrorKind =
  /** 401: nobody's signed in, or their session ended. */
  | 'signedOut'
  /** 403: signed in, but without a `clipper` grant. */
  | 'noAccess'
  /** No answer at all. */
  | 'unreachable'
  /** Anything else the service said no with. */
  | 'failed';

/** What the query and mutation hooks fail with. Its message is fit to show as it is. */
export class ClipperServiceError extends Error {
  constructor(
    readonly kind: ClipperServiceErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ClipperServiceError';
  }
}

/** The error for an answer that isn't a success. */
function responseError({
  status,
  message,
}: {
  status: number;
  message: string;
}): ClipperServiceError {
  if (status === 401) {
    return new ClipperServiceError(
      'signedOut',
      "You're signed out. Sign in again.",
      status,
    );
  }
  if (status === 403) {
    return new ClipperServiceError(
      'noAccess',
      "This account doesn't have access to Clips.",
      status,
    );
  }
  return new ClipperServiceError('failed', message, status);
}

/**
 * Makes a call, turning what it fails with into a ClipperServiceError: `unreachable` when there's
 * no answer. An abort is rethrown as it is, so react-query sees a cancelled query rather than a
 * failed one.
 */
export async function reach<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    if (error instanceof ORPCError) throw responseError(error);
    throw new ClipperServiceError(
      'unreachable',
      "Couldn't reach Clipper. Try again.",
    );
  }
}

/** `reach`, but null when the service answers with one of `statuses`. */
export async function reachUnless<T>(
  statuses: readonly number[],
  call: () => Promise<T>,
): Promise<T | null> {
  try {
    return await reach(call);
  } catch (error) {
    if (
      error instanceof ClipperServiceError &&
      error.status !== undefined &&
      statuses.includes(error.status)
    ) {
      return null;
    }
    throw error;
  }
}

/** Whether a failed query is worth trying again: not when the service gave a definite no (4xx). */
export function shouldRetry(failureCount: number, error: Error): boolean {
  const definite =
    error instanceof ClipperServiceError &&
    error.status !== undefined &&
    error.status < 500;
  return !definite && failureCount < 2;
}
