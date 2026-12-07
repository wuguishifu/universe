import { getAuthUserId } from '@convex-dev/auth/server';
import { v } from 'convex/values';

import { query } from './_generated/server';

/** The signed-in user, or null when signed out. */
export const viewer = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get('users', userId);
    return user ? { userId, email: user.email ?? null } : null;
  },
});

/**
 * What a user chose to be shown as on what they share, or null. Public: it's shown to anyone who
 * opens something they shared, and a user ID only comes from something they shared.
 */
export const displayName = query({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const id = ctx.db.normalizeId('users', userId);
    const user = id && (await ctx.db.get('users', id));
    return user?.displayName ?? null;
  },
});
