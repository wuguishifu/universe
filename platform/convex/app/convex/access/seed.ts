import { createAccount as createAuthAccount } from '@convex-dev/auth/server';
import { v } from 'convex/values';

import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import { internalAction } from '../_generated/server';

import { appValidator } from './apps';
import { normalizeEmail } from './helpers';

/**
 * Makes a password account whose email counts as verified, with grants for `apps`, so it signs in
 * without a code. For a throwaway deployment's seed data (libs/stack), so only a deployment with
 * `SEED_ACCOUNTS=true` allows it: never set that on a real one.
 */
export const createAccount = internalAction({
  args: {
    email: v.string(),
    password: v.string(),
    displayName: v.optional(v.string()),
    apps: v.array(appValidator),
  },
  handler: async (
    ctx,
    { email: rawEmail, password, displayName, apps },
  ): Promise<Id<'users'>> => {
    if (process.env.SEED_ACCOUNTS !== 'true') {
      throw new Error('This deployment does not allow seeded accounts');
    }
    const email = normalizeEmail(rawEmail);
    // first, since an account can only be made for someone with a grant (auth.ts)
    for (const app of apps) {
      await ctx.runMutation(internal.access.internal.grant, { email, app });
    }
    // Convex Auth reads `emailVerified` to mark the account verified, though its type leaves it
    // out, so it's passed as a variable rather than a literal.
    const profile = { email, emailVerified: true, displayName };
    const { user } = await createAuthAccount(ctx, {
      provider: 'password',
      account: { id: email, secret: password },
      profile,
    });
    return user._id;
  },
});
