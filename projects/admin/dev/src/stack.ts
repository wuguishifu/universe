import { defineStack, type SeedContext } from '@libs/stack';
import {
  convexDeploymentEnv,
  convexFunctions,
  convexLogs,
  createAccount,
  type SeedAccount,
} from '@platform/stack-constructs';

const ADMIN: SeedAccount = {
  email: 'admin@example.com',
  password: 'admin-password',
  displayName: 'Admin',
  apps: ['admin'],
};

/** People to manage: accounts with different apps, and invites nobody has accepted yet. */
const ACCOUNTS: SeedAccount[] = [
  {
    email: 'alice@example.com',
    password: 'alice-password',
    displayName: 'Alice',
    apps: ['memories', 'janktm'],
  },
  {
    email: 'bob@example.com',
    password: 'bob-password',
    displayName: 'Bob',
    apps: ['clipper'],
  },
  {
    email: 'charlie@example.com',
    password: 'charlie-password',
    displayName: 'Charlie',
    apps: ['finance', 'memories', 'clipper'],
  },
];
const INVITES = [
  { email: 'dana@example.com', app: 'memories' },
  { email: 'erin@example.com', app: 'janktm' },
] as const;

/**
 * admin-web on a fresh Convex, seeded with an admin, a few accounts with different grants, and
 * invites without an account.
 */
export default defineStack('admin', (s) => {
  const convex = s.convex({ env: convexDeploymentEnv });
  convexFunctions(s, convex);
  convexLogs(s, convex);

  const port = s.port(4205);
  s.serve('admin-web', {
    port,
    // its `build` is the production build; `next dev` builds as pages are opened
    build: false,
    args: () => [`--port=${port.value}`],
    info: () => ({ [ADMIN.email]: ADMIN.password }),
    env: () => ({
      NEXT_PUBLIC_CONVEX_URL: convex.url,
      NEXT_PUBLIC_CONVEX_SITE_URL: convex.siteUrl,
    }),
  });

  s.seed('seed', async ({ log }: SeedContext) => {
    for (const account of [ADMIN, ...ACCOUNTS]) {
      await createAccount(convex, account);
    }
    log(`accounts: ${[ADMIN, ...ACCOUNTS].map((a) => a.email).join(', ')}`);
    for (const invite of INVITES) {
      await convex.run('access/internal:grant', { ...invite });
    }
    log(`invited: ${INVITES.map((i) => i.email).join(', ')}`);
  });
});
