'use client';

import { useAuthToken } from '@convex-dev/auth/react';
import { QueryClient } from '@tanstack/react-query';
import {
  type AppRouter,
  type ClientArgs,
  initClient,
  type InitClientReturn,
  tsRestFetchApi,
} from '@ts-rest/core';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * An app's service for a client (a browser, or a phone app), which calls it directly with the
 * user's Convex token (the service checks it, and the app's grant).
 */
export type ServiceClient<R extends AppRouter> = {
  /** A ts-rest client for the service's routes, as the signed-in user. */
  client: InitClientReturn<R, ClientArgs>;
  /** The service's base URL, for routes ts-rest doesn't describe (the event stream). */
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
export function useServiceClient<R extends AppRouter>(
  router: R,
  baseUrl: string,
): ServiceClient<R> {
  const token = useAuthToken();
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  });
  const getToken = useCallback(() => tokenRef.current, []);
  const [client] = useState(() =>
    initClient(router, {
      baseUrl,
      baseHeaders: {},
      api: async (args) => {
        const current = getToken();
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
          failures < 3 &&
          !(error instanceof ServiceRequestError && error.status < 500),
      },
    },
  });
}

/** A response the service sent that wasn't the one asked for. `code` is the album's error code. */
export class ServiceRequestError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, body: unknown) {
    const code = stringField(body, 'code');
    super(stringField(body, 'message') ?? `The service answered ${status}`);
    this.status = status;
    this.code = code ?? (status === 401 ? 'unauthenticated' : undefined);
  }
}

/** The response's body if it has `status`, else a ServiceRequestError. */
export function expect<
  R extends { status: number; body: unknown },
  S extends R['status'],
>(response: R, status: S): Extract<R, { status: S }>['body'] {
  if (response.status !== status) {
    throw new ServiceRequestError(response.status, response.body);
  }
  return response.body;
}

/** A Convex Auth token's subject is `<userId>|<sessionId>`. */
function userIdOf(token: string): string | null {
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
