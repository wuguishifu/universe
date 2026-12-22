import { defineStack } from '@libs/stack';
import {
  convexDeploymentEnv,
  convexFunctions,
  convexLogs,
  createAccount,
  migrations,
  type SeedAccount,
  webhooksGateway,
} from '@platform/stack-constructs';

import { financeService } from './finance-service';
import { financeWeb } from './finance-web';

const ALICE: SeedAccount = {
  email: 'alice@example.com',
  password: 'alice-password',
  displayName: 'Alice',
  apps: ['finance'],
};

/** No connections, to see where a new user starts. */
const BOB: SeedAccount = {
  email: 'bob@example.com',
  password: 'bob-password',
  displayName: 'Bob',
  apps: ['finance'],
};

/**
 * finance on fresh stores: finance-service, finance-web, and Convex for sign-in. Alice has a year
 * of made-up connections, balances and transactions; Bob has none. Linking a real (sandbox)
 * institution needs Plaid sandbox keys of your own.
 */
export default defineStack('finance', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const convex = s.convex({ env: convexDeploymentEnv });

  const plaid = `linking institutions in finance-web, with Plaid's sandbox (its keys from https://dashboard.plaid.com/developers/keys)`;
  // it won't start without them
  const plaidClientId = s.external('PLAID_CLIENT_ID', {
    for: plaid,
    placeholder: 'not-set',
  });
  const plaidClientSecret = s.external('PLAID_CLIENT_SECRET', {
    for: plaid,
    placeholder: 'not-set',
  });

  migrations(s, { postgres });
  convexFunctions(s, convex);
  convexLogs(s, convex);

  const gateway = webhooksGateway(s, { redis });
  const finance = financeService(s, {
    postgres,
    gateway,
    convex,
    plaidClientId,
    plaidClientSecret,
  });
  financeWeb(s, {
    service: finance.service,
    convex,
    info: () => ({
      [ALICE.email]: ALICE.password,
      [BOB.email]: BOB.password,
    }),
  });

  s.seed('seed', async ({ log, run }) => {
    const aliceId = await createAccount(convex, ALICE);
    await createAccount(convex, BOB);
    log(`accounts: ${ALICE.email}, ${BOB.email}`);
    // finance-service's own made-up data, written straight to the stack's Postgres
    await run('finance-service', 'seed', {
      env: finance.env,
      args: () => [`--args=--user ${aliceId}`],
    });
    log('alice: a year of made-up connections, balances and transactions');
  });
});
