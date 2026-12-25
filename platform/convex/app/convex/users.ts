import { getAuthUserId } from '@convex-dev/auth/server';
import { ConvexError, v } from 'convex/values';

import { mutation, query } from './_generated/server';
import { normalizeDisplayName } from './common/displayName';

/** The signed-in user, or null when signed out. */
export const viewer = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get('users', userId);
    return user
      ? {
          userId,
          email: user.email ?? null,
          displayName: user.displayName ?? null,
        }
      : null;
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

/**
 * Changes what the signed-in user is shown as on what they share, in every app. A blank name removes
 * it. Returns the name as it was saved.
 */
export const setDisplayName = mutation({
  args: { displayName: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError({ code: 'unauthenticated' as const });
    const displayName = normalizeDisplayName(args.displayName);
    if (displayName === undefined) {
      throw new ConvexError({ code: 'display_name_too_long' as const });
    }
    await ctx.db.patch('users', userId, {
      displayName: displayName ?? undefined,
    });
    return displayName;
  },
});
