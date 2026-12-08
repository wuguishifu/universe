'use client';

import type { ClientArgs, InitClientReturn } from '@ts-rest/core';
import { createContext, type ReactNode, useContext } from 'react';

import type { clipperRootRouter } from '@projects/clipper-contracts';

/**
 * A ts-rest client for clipper-service, as whoever the app is signed in as. Each app makes its own,
 * since each reaches the service differently.
 */
export type ClipperClient = InitClientReturn<
  typeof clipperRootRouter,
  ClientArgs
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
