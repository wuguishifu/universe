import { randomBytes } from 'node:crypto';

import {
  type Convex,
  type EnvRecord,
  type External,
  type Postgres,
  type SchemaEnv,
  type Service,
  type Stack,
  unset,
} from '@libs/stack';
import type { WebhooksGateway } from '@platform/stack-constructs';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../service/src/config/environment';

export interface FinanceServiceDeps {
  /** The `finance` schema. */
  postgres: Postgres;
  /** Checks users' tokens and grants. */
  convex: Convex;
  /** Plaid's sandbox keys, for linking; without them only the seeded data works. */
  plaidClientId: External<'PLAID_CLIENT_ID'>;
  plaidClientSecret: External<'PLAID_CLIENT_SECRET'>;
  /** In development, it registers with one at startup. */
  gateway: WebhooksGateway;
}

export interface FinanceService {
  service: Service;
  /** Its env, which its own seed script reads too. */
  env: () => EnvRecord;
}

export function financeService(
  s: Stack,
  {
    postgres,
    convex,
    plaidClientId,
    plaidClientSecret,
    gateway,
  }: FinanceServiceDeps,
): FinanceService {
  const port = s.port(3013);
  // encrypts the access tokens it stores, which go with the stack's Postgres
  const tokenKey = randomBytes(32).toString('base64');

  const env = (): SchemaEnv<typeof environmentSchema> => ({
    ...postgres.env(),
    ...plaidClientId.env(),
    ...plaidClientSecret.env(),
    // the keys a stack gets are sandbox ones: production's would link real accounts
    PLAID_ENV: 'sandbox',
    PLAID_TOKEN_KEY: tokenKey,
    // Plaid can't reach this machine, so items refresh on Refresh
    PLAID_WEBHOOK_URL: '',
    CONVEX_URL: convex.url,
    CONVEX_SITE_URL: convex.siteUrl,
    // nothing in the stack reads it for someone else
    ...unset('API_TOKEN'),
    // a deployed environment's env file can still have it, though nothing reads it
    ...unset('FINANCE_CONVEX_SECRET'),
  });
  const service: Service = s.serve('finance-service', {
    port,
    after: [gateway.service],
    env: () => ({ PORT: port.value, ...env(), ...gateway.clientEnv(service) }),
  });
  return { service, env };
}
