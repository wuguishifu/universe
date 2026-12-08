import { QueryClient } from '@tanstack/react-query';

import { shouldRetry } from './errors';

/**
 * A QueryClient set up for the clipper hooks: data stays fresh for 30 seconds, so a page that was
 * just loaded (or hydrated from the server) isn't fetched again on mount, and a definite no from
 * the service isn't retried.
 */
export function createClipperQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: shouldRetry },
    },
  });
}
