import { ConvexError, v } from 'convex/values';

import { internalMutation, mutation } from '../_generated/server';

import { appValidator } from './apps';
import { requireAppAccess } from './helpers';

/**
 * Signing a desktop app in from the browser, where someone is already signed in (PKCE, as in
 * OAuth's for native apps):
 *
 * 1. The app makes a random verifier, keeps it, and opens a page on the web app with the
 *    verifier's SHA-256 (the challenge).
 * 2. The page calls `create` with it, as the signed-in user, and hands the code it gets back to
 *    the app in a link the app's registered for.
 * 3. The app signs in with the `desktop` provider (auth.ts), sending the code and the verifier.
 *    That redeems the code, once, and Convex Auth makes the app a session of its own.
 *
 * A code is useless without the verifier, which never leaves the app, so it can go through the
 * browser and a link. It also means a link someone else made can't sign the app in to their
 * account: their code is tied to their challenge, not to the app's verifier.
 */

/** How long someone has to go from the page back to the app. */
const CODE_TTL_MS = 5 * 60 * 1000;

/** A base64url SHA-256, as the app sends it: 43 characters, no padding. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export const create = mutation({
  args: { app: appValidator, challenge: v.string() },
  handler: async (ctx, { app, challenge }) => {
    const viewer = await requireAppAccess(ctx, app);
    if (!CHALLENGE.test(challenge)) {
      throw new ConvexError({ code: 'invalid_challenge' as const });
    }
    // One at a time: a code from an earlier visit to the page stops working.
    const earlier = await ctx.db
      .query('desktopSignIns')
      .withIndex('by_user', (q) => q.eq('userId', viewer.userId))
      .collect();
    for (const row of earlier) await ctx.db.delete('desktopSignIns', row._id);
    const code = await ctx.db.insert('desktopSignIns', {
      userId: viewer.userId,
      challenge,
      expiresAt: Date.now() + CODE_TTL_MS,
    });
    return { code };
  },
});

/**
 * The user a code signs in, if it's current and `challenge` is the one it was made for. Called
 * by the `desktop` provider with the verifier's hash. A code is used up by any attempt, right or
 * wrong, so it can't be guessed at.
 */
export const redeem = internalMutation({
  args: { code: v.string(), challenge: v.string() },
  handler: async (ctx, { code, challenge }) => {
    const id = ctx.db.normalizeId('desktopSignIns', code);
    const row = id ? await ctx.db.get('desktopSignIns', id) : null;
    if (!row) return null;
    await ctx.db.delete('desktopSignIns', row._id);
    if (row.expiresAt < Date.now() || row.challenge !== challenge) return null;
    return row.userId;
  },
});

/** Codes nobody came back with. */
export const expireStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const stale = await ctx.db
      .query('desktopSignIns')
      .withIndex('by_expiry', (q) => q.lt('expiresAt', Date.now()))
      .take(500);
    for (const row of stale) await ctx.db.delete('desktopSignIns', row._id);
  },
});
