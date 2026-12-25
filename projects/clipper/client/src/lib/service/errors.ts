import { z } from 'zod';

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

const errorBodySchema = z.object({ message: z.string() });

/** The error for a response with a status the caller didn't want. */
export function responseError(response: {
  status: number;
  body: unknown;
}): ClipperServiceError {
  const { status } = response;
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
  const body = errorBodySchema.safeParse(response.body);
  return new ClipperServiceError(
    'failed',
    body.success ? body.data.message : `clipper-service returned ${status}`,
    status,
  );
}

/**
 * Makes a call, turning a rejection (no answer) into an `unreachable` error. An abort is rethrown
 * as it is, so react-query sees a cancelled query rather than a failed one.
 */
export async function reach<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    // By name: React Native's fetch has its own DOMException, and may not have a global one.
    if (error instanceof Error && error.name === 'AbortError') {
      throw error;
    }
    throw new ClipperServiceError(
      'unreachable',
      "Couldn't reach Clipper. Try again.",
    );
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
