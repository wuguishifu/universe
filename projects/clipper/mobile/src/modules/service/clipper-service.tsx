import { useAuthToken } from '@convex-dev/auth/react';
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { initClient, tsRestFetchApi } from '@ts-rest/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  ClipperServiceProvider,
  createClipperQueryClient,
} from '@projects/clipper-client';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { env } from '../env';

// TanStack Query's "window focus" is the app coming to the front.
focusManager.setEventListener((setFocused) => {
  const subscription = AppState.addEventListener('change', (state) =>
    setFocused(state === 'active'),
  );
  return () => subscription.remove();
});

/**
 * clipper-service, called directly with the user's Convex token (the service checks it, and the
 * `clipper` grant), for `@projects/clipper-client`'s queries. Lives in the signed-in screens'
 * layout, so signing out drops the cache with them.
 */
export function ClipperService({ children }: { children: ReactNode }) {
  const token = useAuthToken();
  // Read per request, so a refreshed token is used straight away.
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  });
  const [client] = useState(() =>
    initClient(clipperRootRouter, {
      baseUrl: env.clipperServiceUrl,
      baseHeaders: {},
      api: async (args) => {
        const current = tokenRef.current;
        return await tsRestFetchApi({
          ...args,
          headers: {
            ...args.headers,
            ...(current ? { authorization: `Bearer ${current}` } : {}),
          },
        });
      },
    }),
  );
  const [queryClient] = useState(createClipperQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <ClipperServiceProvider client={client}>
        {children}
      </ClipperServiceProvider>
    </QueryClientProvider>
  );
}
