import 'server-only';

import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import { financeRootRouter } from '@projects/finance-contracts';

import { requireEnv } from '../server-env';

export type FinanceServiceClient = JsonifiedClient<
  ContractRouterClient<typeof financeRootRouter>
>;

/**
 * A client for finance-service that acts as the user `convexToken` belongs to: the service checks
 * the token itself, so this app's server can't act as anyone it doesn't have a session for.
 */
export function financeServiceClient(
  convexToken: string,
): FinanceServiceClient {
  const cfClientId = process.env.CF_ACCESS_CLIENT_ID;
  const cfClientSecret = process.env.CF_ACCESS_CLIENT_SECRET;
  return createORPCClient(
    new OpenAPILink(financeRootRouter, {
      url: requireEnv('FINANCE_SERVICE_URL').replace(/\/+$/, ''),
      headers: {
        authorization: `Bearer ${convexToken}`,
        // Optional Cloudflare Access service token, for a service behind Access.
        ...(cfClientId && cfClientSecret
          ? {
              'CF-Access-Client-Id': cfClientId,
              'CF-Access-Client-Secret': cfClientSecret,
            }
          : {}),
      },
    }),
  );
}
