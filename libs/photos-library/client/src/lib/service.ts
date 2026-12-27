'use client';

import { useAuthToken } from '@convex-dev/auth/react';
import { createORPCClient, ORPCError } from '@orpc/client';
import type { AnyContractRouter, ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A client for a service's routes. A call answers with the route's output, and an answer that isn't
 * a success is thrown as an ORPCError, with its `status` and `code`.
 */
export type RouterClient<R extends AnyContractRouter> = JsonifiedClient<
  ContractRouterClient<R>
>;

/**
 * An app's service for a client (a browser, or a phone app), which calls it directly with the
 * user's Convex token (the service checks it, and the app's grant).
 */
export type ServiceClient<R extends AnyContractRouter> = {
  /** Calls the service's routes, as the signed-in user. */
  client: RouterClient<R>;
  /** The service's base URL, for what the contract doesn't describe (the event stream). */
  baseUrl: string;
  /** The signed-in user's token now (it's refreshed as it nears expiry), or null before sign-in. */
  getToken: () => string | null;
  /** The signed-in user's ID, from their token, or null before there is one. */
  userId: string | null;
};

/**
 * A client for the service at `baseUrl` with `router`'s routes, sending the signed-in user's token.
 * The token is read per request, so a refreshed one is used straight away.
 */
export function useServiceClient<R extends AnyContractRouter>(
  router: R,
  baseUrl: string,
): ServiceClient<R> {
  const token = useAuthToken();
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  });
  const getToken = useCallback(() => tokenRef.current, []);
  const [client] = useState((): RouterClient<R> =>
    createORPCClient(
      new OpenAPILink(router, {
        url: baseUrl,
        headers: () => {
          const current = getToken();
          return current ? { authorization: `Bearer ${current}` } : {};
        },
      }),
    ),
  );
  return {
    client,
    baseUrl,
    getToken,
    userId: token === null ? null : userIdOf(token),
  };
}

/**
 * The QueryClient for a service's queries. By default for a client that's told when something
 * changed (the web's live events), so nothing goes stale by itself; one that isn't passes its own
 * `staleTime` and `refetchOnWindowFocus`.
 */
export function createServiceQueryClient({
  staleTime = Infinity,
  refetchOnWindowFocus = false,
}: { staleTime?: number; refetchOnWindowFocus?: boolean } = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime,
        refetchOnWindowFocus,
        // A 4xx won't go differently the next time.
        retry: (failures, error) =>
          failures < 3 && !(error instanceof ORPCError && error.status < 500),
      },
    },
  });
}

/** A Convex Auth token's subject is `<userId>|<sessionId>`. */
export function userIdOf(token: string): string | null {
  try {
    const payload: unknown = JSON.parse(
      atob((token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/')),
    );
    return stringField(payload, 'sub')?.split('|')[0] || null;
  } catch {
    return null;
  }
}

function stringField(value: unknown, field: string): string | undefined {
  if (typeof value !== 'object' || value === null || !(field in value)) {
    return undefined;
  }
  const found: unknown = Reflect.get(value, field);
  return typeof found === 'string' ? found : undefined;
}
