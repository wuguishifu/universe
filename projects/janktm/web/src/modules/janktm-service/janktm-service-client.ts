import 'server-only';

import { initClient } from '@ts-rest/core';

import { janktmRootRouter } from '@projects/janktm-contracts';

import { requireEnv } from '../server-env';

/**
 * A client for janktm-service's user routes, for this app's server, that acts as the user
 * `convexToken` belongs to: the service checks the token itself, so this app's server can't act as
 * anyone it doesn't have a session for. The browser has its own (janktm-service-provider.tsx).
 */
export function janktmServiceClient(convexToken: string) {
  const cfClientId = process.env.CF_ACCESS_CLIENT_ID;
  const cfClientSecret = process.env.CF_ACCESS_CLIENT_SECRET;
  return initClient(janktmRootRouter, {
    baseUrl: requireEnv('JANKTM_SERVICE_URL').replace(/\/+$/, ''),
    baseHeaders: {
      authorization: `Bearer ${convexToken}`,
      // Optional Cloudflare Access service token, for a service behind Access.
      ...(cfClientId && cfClientSecret
        ? {
            'CF-Access-Client-Id': cfClientId,
            'CF-Access-Client-Secret': cfClientSecret,
          }
        : {}),
    },
  });
}

export type JanktmServiceClient = ReturnType<typeof janktmServiceClient>;
