import { z } from 'zod';

import { defineStack, type SeedContext } from '@libs/stack';
import {
  convexDeploymentEnv,
  convexFunctions,
  convexLogs,
  createAccount,
  type SeedAccount,
  signIn,
} from '@platform/stack-constructs';

const requestsSchema = z.object({
  pending: z.array(z.object({ id: z.string() })),
});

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

/** People asking for an app: a stranger, someone who already uses other apps, and one to decline. */
const REQUESTS = [
  { email: 'frank@example.com', note: 'We play ARC Raiders together' },
  { email: 'alice@example.com' },
];
const DECLINED_REQUEST = { email: 'grace@example.com', note: 'let me in' };

/**
 * admin-web on a fresh Convex, seeded with an admin, a few accounts with different grants,
 * invites without an account, and requests for access.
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

    // The one to decline goes first, while it's the only one there.
    const request = (args: { email: string; note?: string }) =>
      convex.call('mutation', 'access/requests:create', {
        app: 'clipper',
        ...args,
      });
    const token = await signIn(convex, ADMIN);
    await request(DECLINED_REQUEST);
    const { pending } = requestsSchema.parse(
      await convex.call('query', 'access/admin:requests', {}, token),
    );
    for (const { id: requestId } of pending) {
      await convex.call(
        'mutation',
        'access/admin:declineRequest',
        { requestId },
        token,
      );
    }
    for (const args of REQUESTS) await request(args);
    log(`asked for clipper: ${REQUESTS.map((r) => r.email).join(', ')}`);
  });
});
