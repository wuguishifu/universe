import 'server-only';

import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import { janktmRootRouter } from '@projects/janktm-contracts';

import { requireEnv } from '../server-env';

export type JanktmServiceClient = JsonifiedClient<
  ContractRouterClient<typeof janktmRootRouter>
>;

/**
 * A client for janktm-service's user routes, for this app's server, that acts as the user
 * `convexToken` belongs to: the service checks the token itself, so this app's server can't act as
 * anyone it doesn't have a session for. The browser has its own (janktm-service-provider.tsx).
 */
export function janktmServiceClient(convexToken: string): JanktmServiceClient {
  return createORPCClient(
    new OpenAPILink(janktmRootRouter, {
      url: requireEnv('JANKTM_SERVICE_URL').replace(/\/+$/, ''),
      headers: { authorization: `Bearer ${convexToken}` },
    }),
  );
}
