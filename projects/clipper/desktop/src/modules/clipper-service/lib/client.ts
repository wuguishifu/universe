import { createORPCClient } from '@orpc/client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import { clipperRootRouter } from '@projects/clipper-contracts';
import type { ClipperClient } from '@projects/clipper-ui';

import { SERVICE_ORIGIN, serviceFetch } from './service-fetch';

/**
 * clipper-service, as the signed-in user, typed by its contract. A call answers with the route's
 * output. An answer that isn't a success is thrown as an ORPCError (401 when signed out, 403
 * without a `clipper` grant), and anything else means the service couldn't be reached.
 */
export const clipperService: ClipperClient = createORPCClient(
  new OpenAPILink(clipperRootRouter, {
    url: SERVICE_ORIGIN,
    fetch: (request) => serviceFetch(request),
  }),
);
