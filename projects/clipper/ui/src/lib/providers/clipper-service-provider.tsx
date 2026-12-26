'use client';

import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { createContext, type ReactNode, useContext } from 'react';

import type { clipperRootRouter } from '@projects/clipper-contracts';

/**
 * A client for clipper-service, as whoever the app is signed in as. Each app makes its own, since
 * each reaches the service differently. A call answers with the route's output, and an answer that
 * isn't a success is thrown as an ORPCError.
 */
export type ClipperClient = JsonifiedClient<
  ContractRouterClient<typeof clipperRootRouter>
>;

const ClipperServiceContext = createContext<ClipperClient | null>(null);

/**
 * Gives the clipper hooks below it the client to call clipper-service with. They need a
 * QueryClientProvider above it too (see createClipperQueryClient).
 */
export function ClipperServiceProvider({
  client,
  children,
}: {
  client: ClipperClient;
  children: ReactNode;
}) {
  return (
    <ClipperServiceContext.Provider value={client}>
      {children}
    </ClipperServiceContext.Provider>
  );
}

export function useClipperClient(): ClipperClient {
  const client = useContext(ClipperServiceContext);
  if (!client) {
    throw new Error('useClipperClient needs a ClipperServiceProvider above it');
  }
  return client;
}
