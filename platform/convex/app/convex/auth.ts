import { ConvexCredentials } from '@convex-dev/auth/providers/ConvexCredentials';
import { Password } from '@convex-dev/auth/providers/Password';
import { convexAuth } from '@convex-dev/auth/server';
import { ConvexError } from 'convex/values';

import { internal } from './_generated/api';
import { ResetPasswordOtp, VerifyEmailOtp } from './access/emails';
import { normalizeEmail } from './access/helpers';
import { passwordCrypto } from './access/passwordHash';

/**
 * Email + password, invite-only. Accounts are deployment-wide, so every app on this deployment that
 * uses Convex Auth shares these users; what each person can use is up to their grants
 * (access/tables.ts), managed in admin-web.
 *
 * - Signing up needs a grant for at least one app, so uninvited emails never get an account (or a
 *   code emailed to them).
 * - An address is verified with an emailed code before its first session, so whoever is invited
 *   has to own the address.
 * - Every new session needs a grant for at least one app. Which app is checked by the app itself:
 *   its proxy (@libs/web-auth) for pages and appQuery/appMutation (access/functions.ts) for data.
 * - A desktop app can also sign in with a one-time code from the web app, where its user is
 *   already signed in (the `desktop` provider, access/desktopSignIn.ts).
 */
export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password({
      profile: (params) => ({ email: normalizeEmail(params.email) }),
      verify: VerifyEmailOtp,
      reset: ResetPasswordOtp,
      crypto: passwordCrypto,
    }),
    // A desktop app signing in with a code from the web app (access/desktopSignIn.ts).
    ConvexCredentials({
      id: 'desktop',
      authorize: async ({ code, verifier }, ctx) => {
        if (typeof code !== 'string' || typeof verifier !== 'string') {
          throw new ConvexError({ code: 'invalid_sign_in_code' as const });
        }
        const userId = await ctx.runMutation(
          internal.access.desktopSignIn.redeem,
          { code, challenge: await sha256Base64Url(verifier) },
        );
        if (!userId) {
          throw new ConvexError({ code: 'invalid_sign_in_code' as const });
        }
        return { userId };
      },
    }),
  ],
  callbacks: {
    // Runs in the same mutation that creates the user, so throwing here means no account at all.
    async afterUserCreatedOrUpdated(ctx, { userId, existingUserId }) {
      if (existingUserId !== null) return;
      if (
        !(await ctx.runQuery(internal.access.internal.canSignIn, { userId }))
      ) {
        throw new ConvexError({ code: 'not_invited' as const });
      }
    },
    async beforeSessionCreation(ctx, { userId }) {
      if (
        !(await ctx.runQuery(internal.access.internal.canSignIn, { userId }))
      ) {
        throw new ConvexError({ code: 'no_access' as const });
      }
    },
  },
});

/** base64url (no padding) of `text`'s SHA-256, as a PKCE challenge is made. */
async function sha256Base64Url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  let binary = '';
  for (const byte of new Uint8Array(digest))
    binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
