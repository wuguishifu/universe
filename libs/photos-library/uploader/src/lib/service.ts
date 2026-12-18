import { initClient, initContract, tsRestFetchApi } from '@ts-rest/core';

import {
  albumsRoutes,
  itemsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import type { Connection } from './connection';
import { type Session, SignedOutError } from './session';

const c = initContract();

/** The library's routes, where every app's service mounts them. */
const router = c.router(
  {
    albums: c.router(albumsRoutes, { pathPrefix: '/albums' }),
    items: c.router(itemsRoutes, { pathPrefix: '/items' }),
    uploads: c.router(uploadsRoutes, { pathPrefix: '/uploads' }),
  },
  { pathPrefix: '/api', strictStatusCodes: true },
);

/** So a request left hanging (the machine slept, or changed networks) fails and is retried. */
const REQUEST_TIMEOUT_MS = 60_000;

export type Service = ReturnType<typeof createService>;

/** A client for the service, as the signed-in user. */
export function createService(
  serviceUrl: string,
  session: Session,
  connection: Connection,
) {
  return initClient(router, {
    baseUrl: serviceUrl,
    baseHeaders: {},
    api: async (args) => {
      const send = (token: string) =>
        tsRestFetchApi({
          ...args,
          headers: { ...args.headers, authorization: `Bearer ${token}` },
          fetchOptions: {
            ...args.fetchOptions,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          },
        });
      try {
        const token = await session.token();
        const response = await send(token);
        if (response.status === 401) {
          return await send(await session.token(token));
        }
        if (response.status >= 500) await connection.check();
        return response;
      } catch (error) {
        if (error instanceof SignedOutError) {
          // What the service would say, so it isn't retried as a lost connection.
          return { status: 401, body: {}, headers: new Headers() };
        }
        await connection.check();
        throw error;
      }
    },
  });
}
