import { ORPCError } from '@orpc/client';

/** Why an album or item couldn't load, for a screen's message. */
export function describeLoadError(error: unknown): string {
  if (error instanceof ORPCError && error.status === 403) {
    return "This account can't see it.";
  }
  return 'Check your connection and try again.';
}
