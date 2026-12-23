import { z } from 'zod';

import {
  type Convex,
  type Service,
  type Stack,
  type Task,
  unset,
} from '@libs/stack';

/** What the Convex CLI needs to act on the stack's deployment, from platform/convex/app. */
function cliEnv(convex: Convex) {
  return {
    ...convex.cliEnv(),
    // the CLI refuses to pick between these and the self-hosted deployment
    ...unset('CONVEX_DEPLOYMENT', 'CONVEX_URL', 'CONVEX_SITE_URL'),
  };
}

/**
 * Pushes platform/convex/app's functions to the stack's Convex once, before any service starts.
 * It's `convex deploy` rather than `convex dev`, which would rewrite platform/convex/app's
 * `.env.local` to point at the stack, so changes to the functions need the stack restarted. With
 * codegen off, nothing in the repo is written.
 */
export function convexFunctions(s: Stack, convex: Convex): Task {
  return s.run('convex-app', 'convex', {
    name: 'convex-functions',
    args: () => [
      '--',
      'deploy',
      '--codegen',
      'disable',
      '--typecheck',
      'disable',
    ],
    env: () => cliEnv(convex),
  });
}

/** Streams the functions' logs, which is where sign-up and password reset codes go. */
export function convexLogs(s: Stack, convex: Convex): Service {
  return s.serve('convex-app', {
    name: 'convex-logs',
    target: 'convex',
    // nothing to build: it only reads the deployment's logs
    build: false,
    args: () => ['--', 'logs'],
    env: () => cliEnv(convex),
  });
}

/** What platform/convex/app needs set on a stack's Convex deployment. */
export function convexDeploymentEnv(): Record<string, string> {
  return {
    // Convex Auth requires it, for redirects, which password sign-in doesn't use
    SITE_URL: 'http://localhost',
    // emails, such as sign-in codes, go to the functions' logs instead
    AUTH_LOG_CODES: 'true',
    AUTH_EMAIL_FROM: 'Universe <auth@localhost>',
    // only for links in emails, which are logged too; the apps' usual ports, not looked up
    ADMIN_WEB_URL: 'http://localhost:4205',
    CLIPPER_WEB_URL: 'http://localhost:4206',
    // Turnstile's published test keys, which pass everyone on any domain
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    // lets seeds make accounts (createAccount)
    SEED_ACCOUNTS: 'true',
  };
}

export interface SeedAccount {
  email: string;
  /** At least 8 characters. */
  password: string;
  displayName?: string;
  /** The apps it has grants for, e.g. `memories`. */
  apps: string[];
}

/** Makes an account that signs in with its password, no code needed. Returns its user ID. */
export async function createAccount(
  convex: Convex,
  account: SeedAccount,
): Promise<string> {
  return z
    .string()
    .parse(await convex.run('access/seed:createAccount', { ...account }));
}

const signInResultSchema = z.object({
  tokens: z.object({ token: z.string() }),
});

/** Signs in with a password, as an app does, and returns the session's JWT. */
export async function signIn(
  convex: Convex,
  { email, password }: Pick<SeedAccount, 'email' | 'password'>,
): Promise<string> {
  const result = signInResultSchema.safeParse(
    await convex.call('action', 'auth:signIn', {
      provider: 'password',
      params: { email, password, flow: 'signIn' },
    }),
  );
  if (!result.success) {
    throw new Error(`${email} didn't get a session; is the email verified?`);
  }
  return result.data.tokens.token;
}
