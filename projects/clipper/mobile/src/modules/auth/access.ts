import { useConvexAuth, useQuery } from 'convex/react';

import { api } from '@platform/convex-contracts';

export type ClipperAccess =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'noAccess' | 'ok'; email: string | null };

/**
 * Whether the user is signed in, and has the `clipper` grant: the same question clipper-web's
 * proxy asks for every page (`access.viewer.status`). clipper-service checks the grant itself too.
 */
export function useClipperAccess(): ClipperAccess {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const viewer = useQuery(
    api.access.viewer.status,
    isAuthenticated ? { app: 'clipper' } : 'skip',
  );
  if (isLoading) return { status: 'loading' };
  if (!isAuthenticated) return { status: 'signedOut' };
  if (viewer === undefined) return { status: 'loading' };
  // Convex can see the token as expired before the client has noticed.
  if (viewer.status === 'signedOut') return { status: 'signedOut' };
  return { status: viewer.status, email: viewer.email };
}
