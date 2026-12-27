import { createORPCClient } from '@orpc/client';
import { oc } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import type { RouterClient } from '@libs/photos-library-client';
import {
  albumsRoutes,
  itemsRoutes,
  uploadsRoutes,
} from '@libs/photos-library-contracts';

import type { Connection } from './connection';
import { type Session, SignedOutError } from './session';

/** The library's routes, where every app's service mounts them. */
const router = oc.prefix('/api').router({
  albums: oc.prefix('/albums').router(albumsRoutes),
  items: oc.prefix('/items').router(itemsRoutes),
  uploads: oc.prefix('/uploads').router(uploadsRoutes),
});

/** So a request left hanging (the machine slept, or changed networks) fails and is retried. */
const REQUEST_TIMEOUT_MS = 60_000;

export type Service = RouterClient<typeof router>;

/** A client for the service, as the signed-in user. */
export function createService(
  serviceUrl: string,
  session: Pick<Session, 'token'>,
  connection: Connection,
): Service {
  return createORPCClient(
    new OpenAPILink(router, {
      url: serviceUrl,
      fetch: async (request, init) => {
        const send = (token: string) => {
          // A clone, since a request's body can only be sent once.
          const authorized = request.clone();
          authorized.headers.set('authorization', `Bearer ${token}`);
          return fetch(authorized, {
            ...init,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
        };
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
            return Response.json({}, { status: 401 });
          }
          await connection.check();
          throw error;
        }
      },
    }),
  );
}
