import { ConvexError, v } from 'convex/values';

import { internal } from '../_generated/api';
import {
  action,
  internalMutation,
  mutation,
  type MutationCtx,
  query,
} from '../_generated/server';

import { type RequestableApp, requestableAppValidator } from './apps';
import { findGrant, getViewer, validEmail } from './helpers';
import { requireHuman } from './turnstile';

/** Asking for access to an app. An admin approves or declines it in admin-web (./admin.ts). */

/** Long enough to say who you are. */
const MAX_NOTE_LENGTH = 280;

/** Bounds what a flood of made-up requests that gets past Turnstile leaves to clear. */
const MAX_PENDING_PER_APP = 100;

const requestArgs = {
  app: requestableAppValidator,
  email: v.string(),
  note: v.optional(v.string()),
};

/**
 * Asks for `app` for `email`, from someone who isn't signed in, once Turnstile says they're a
 * person (./turnstile.ts). The address isn't verified: approving a request only invites it, and
 * signing up emails it a code.
 *
 * It returns nothing whether or not the email already has access, has asked, or was declined, so
 * it can't be used to find that out.
 */
export const create = action({
  args: { ...requestArgs, turnstileToken: v.string() },
  handler: async (ctx, { turnstileToken, ...request }): Promise<void> => {
    await requireHuman(turnstileToken);
    await ctx.runMutation(internal.access.requests.record, request);
  },
});

/** `create`'s second half. Actions can call Turnstile, but only mutations can write. */
export const record = internalMutation({
  args: requestArgs,
  handler: async (ctx, request) => await recordRequest(ctx, request),
});

/** The site key to show Turnstile with, for `create`. */
export const turnstileSiteKey = query({
  args: {},
  handler: () => process.env.TURNSTILE_SITE_KEY ?? null,
});

/** Asks for `app` for the signed-in user. Their account takes the place of Turnstile. */
export const createForViewer = mutation({
  args: { app: requestableAppValidator },
  handler: async (ctx, { app }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) {
      throw new ConvexError({ code: 'unauthenticated' as const });
    }
    await recordRequest(ctx, { app, email: viewer.email });
  },
});

async function recordRequest(
  ctx: MutationCtx,
  { app, email: rawEmail, note: rawNote }: RequestArgs,
): Promise<void> {
  const email = validEmail(rawEmail);
  const note = rawNote?.trim() || undefined;
  if (note && note.length > MAX_NOTE_LENGTH) {
    throw new ConvexError({ code: 'note_too_long' as const });
  }
  // Before looking the email up, so being full says nothing about it either.
  const pending = await ctx.db
    .query('accessRequests')
    .withIndex('by_app_status', (q) => q.eq('app', app).eq('status', 'pending'))
    .take(MAX_PENDING_PER_APP);
  if (pending.length === MAX_PENDING_PER_APP) {
    throw new ConvexError({ code: 'too_many_requests' as const });
  }

  if (await findGrant(ctx, email, app)) return;
  const asked = await ctx.db
    .query('accessRequests')
    .withIndex('by_email_app', (q) => q.eq('email', email).eq('app', app))
    .unique();
  if (asked) return;

  const requestId = await ctx.db.insert('accessRequests', {
    email,
    app,
    note,
    status: 'pending',
    requestedAt: Date.now(),
  });
  // Scheduled, so failing to send it doesn't lose the request.
  await ctx.scheduler.runAfter(0, internal.access.requestEmails.notifyAdmins, {
    requestId,
  });
}

type RequestArgs = { app: RequestableApp; email: string; note?: string };

/**
 * Whether the signed-in user has asked for `app`, for its no-access page. A declined request
 * counts, so the page doesn't give that away.
 */
export const hasRequested = query({
  args: { app: requestableAppValidator },
  handler: async (ctx, { app }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return false;
    const request = await ctx.db
      .query('accessRequests')
      .withIndex('by_email_app', (q) =>
        q.eq('email', viewer.email).eq('app', app),
      )
      .unique();
    return request !== null;
  },
});
