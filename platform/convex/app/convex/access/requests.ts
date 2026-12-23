import { ConvexError, v } from 'convex/values';

import { internal } from '../_generated/api';
import { mutation, query } from '../_generated/server';

import { requestableAppValidator } from './apps';
import { findGrant, getViewer, validEmail } from './helpers';

/** Asking for access to an app. An admin approves or declines it in admin-web (./admin.ts). */

/** Long enough to say who you are. */
const MAX_NOTE_LENGTH = 280;

/** Anyone can ask, so this bounds what a flood of made-up requests leaves to clear. */
const MAX_PENDING_PER_APP = 100;

/** Admins are emailed about a request only if none that's still waiting came in this recently. */
const NOTIFY_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Asks for `app` for `email`. The address isn't verified: approving a request only invites it, and
 * signing up emails it a code.
 *
 * It returns nothing whether or not the email already has access, has asked, or was declined, so
 * it can't be used to find that out.
 */
export const create = mutation({
  args: {
    app: requestableAppValidator,
    email: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { app, email: rawEmail, note: rawNote }) => {
    const email = validEmail(rawEmail);
    const note = rawNote?.trim() || undefined;
    if (note && note.length > MAX_NOTE_LENGTH) {
      throw new ConvexError({ code: 'note_too_long' as const });
    }
    // Before looking the email up, so being full says nothing about it either.
    const pending = await ctx.db
      .query('accessRequests')
      .withIndex('by_app_status', (q) =>
        q.eq('app', app).eq('status', 'pending'),
      )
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

    const now = Date.now();
    const recent = await ctx.db
      .query('accessRequests')
      .withIndex('by_status_requestedAt', (q) =>
        q.eq('status', 'pending').gt('requestedAt', now - NOTIFY_INTERVAL_MS),
      )
      .first();
    const requestId = await ctx.db.insert('accessRequests', {
      email,
      app,
      note,
      status: 'pending',
      requestedAt: now,
    });
    if (!recent) {
      // Scheduled, so failing to send it doesn't lose the request.
      await ctx.scheduler.runAfter(
        0,
        internal.access.requestEmails.notifyAdmins,
        { requestId },
      );
    }
  },
});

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
