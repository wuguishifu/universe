'use client';

import { useAuthToken } from '@convex-dev/auth/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  type ClientArgs,
  initClient,
  type InitClientReturn,
  tsRestFetchApi,
} from '@ts-rest/core';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import { janktmRootRouter } from '@projects/janktm-contracts';

/** A ts-rest client for janktm-service, as the signed-in user. */
export type JanktmClient = InitClientReturn<
  typeof janktmRootRouter,
  ClientArgs
>;

type JanktmService = {
  client: JanktmClient;
  /** The service's base URL, for routes ts-rest doesn't describe (the event stream). */
  baseUrl: string;
  /** The signed-in user's token now (it's refreshed as it nears expiry), or null before sign-in. */
  getToken: () => string | null;
  /** The signed-in user's ID, from their token, or null before there is one. */
  userId: string | null;
};

const JanktmServiceContext = createContext<JanktmService | null>(null);

/**
 * janktm-service for the browser, which calls it directly with the user's Convex token (the
 * service checks it, and the `janktm` grant), and a QueryClient for the hooks that use it.
 */
export function JanktmServiceProvider({ children }: { children: ReactNode }) {
  const token = useAuthToken();
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  });
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Live events say when something changed.
            staleTime: Infinity,
            refetchOnWindowFocus: false,
            retry: (failures, error) =>
              failures < 3 &&
              !(error instanceof JanktmRequestError && error.status < 500),
          },
        },
      }),
  );
  const [service] = useState(() => {
    const baseUrl = janktmServiceUrl();
    const getToken = () => tokenRef.current;
    const client = initClient(janktmRootRouter, {
      baseUrl,
      baseHeaders: {},
      // The token is read per request, so a refreshed one is used straight away.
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
    });
    return { client, baseUrl, getToken };
  });

  return (
    <QueryClientProvider client={queryClient}>
      <JanktmServiceContext.Provider
        value={{ ...service, userId: token === null ? null : userIdOf(token) }}
      >
        {children}
      </JanktmServiceContext.Provider>
    </QueryClientProvider>
  );
}

export function useJanktmService(): JanktmService {
  const service = useContext(JanktmServiceContext);
  if (!service) {
    throw new Error('useJanktmService needs a JanktmServiceProvider above it');
  }
  return service;
}

/** A response janktm-service sent that wasn't the one asked for. `code` is the album's error code. */
export class JanktmRequestError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, body: unknown) {
    const code = stringField(body, 'code');
    super(stringField(body, 'message') ?? `janktm-service answered ${status}`);
    this.status = status;
    this.code = code ?? (status === 401 ? 'unauthenticated' : undefined);
  }
}

/** The response's body if it has `status`, else a JanktmRequestError. */
export function expect<
  R extends { status: number; body: unknown },
  S extends R['status'],
>(response: R, status: S): Extract<R, { status: S }>['body'] {
  if (response.status !== status) {
    throw new JanktmRequestError(response.status, response.body);
  }
  return response.body;
}

function janktmServiceUrl(): string {
  // Written out whole, so Next inlines it into the client bundle.
  const url = process.env.NEXT_PUBLIC_JANKTM_SERVICE_URL;
  if (!url) {
    throw new Error(
      'Missing NEXT_PUBLIC_JANKTM_SERVICE_URL environment variable',
    );
  }
  return url.replace(/\/+$/, '');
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
