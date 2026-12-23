import { v } from 'convex/values';

import { internalMutation } from '../_generated/server';

import {
  APP_LABELS,
  type RequestableApp,
  requestableAppValidator,
} from './apps';
import { sendEmail } from './emails';

/** The emails about requests for access (./requests.ts). */

/** The env vars with the web apps' addresses, for links. */
const WEB_URL_ENV: Record<RequestableApp | 'admin', string> = {
  admin: 'ADMIN_WEB_URL',
  clipper: 'CLIPPER_WEB_URL',
};

/** Admins aren't emailed again this soon while a request they were emailed about is waiting. */
const NOTIFY_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Tells everyone with an `admin` grant about a request, unless it's been dealt with already or
 * they were emailed about another one recently. `notifiedAt` is set along with the emails, so if
 * they fail, the next request tries again.
 */
export const notifyAdmins = internalMutation({
  args: { requestId: v.id('accessRequests') },
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get('accessRequests', requestId);
    if (request?.status !== 'pending') return;
    const now = Date.now();
    const recent = await ctx.db
      .query('accessRequests')
      .withIndex('by_status_notifiedAt', (q) =>
        q.eq('status', 'pending').gt('notifiedAt', now - NOTIFY_INTERVAL_MS),
      )
      .first();
    if (recent) return;
    const label = APP_LABELS[request.app];
    const text = [
      `${request.email} asked for access to ${label}.`,
      ...(request.note ? [`They said: ${request.note}`] : []),
      `Approve or decline it: ${webUrl('admin')}/requests`,
    ].join('\n\n');
    const admins = await ctx.db
      .query('accessGrants')
      .withIndex('by_app', (q) => q.eq('app', 'admin'))
      .collect();
    for (const admin of admins) {
      await sendEmail(ctx, {
        to: admin.email,
        subject: `Access request for ${label}`,
        text,
      });
    }
    await ctx.db.patch('accessRequests', requestId, { notifiedAt: now });
  },
});

/** Tells someone their request was approved, and what to do next. */
export const approved = internalMutation({
  args: {
    email: v.string(),
    app: requestableAppValidator,
    hasAccount: v.boolean(),
  },
  handler: async (ctx, { email, app, hasAccount }) => {
    const label = APP_LABELS[app];
    const url = `${webUrl(app)}/sign-in`;
    await sendEmail(ctx, {
      to: email,
      subject: `You have access to ${label}`,
      text: hasAccount
        ? `Your request for access to ${label} was approved. Sign in with the account you already have: ${url}`
        : `Your request for access to ${label} was approved. Create your account with this email address: ${url}`,
    });
  },
});

function webUrl(app: keyof typeof WEB_URL_ENV): string {
  const name = WEB_URL_ENV[app];
  const url = process.env[name];
  if (!url) throw new Error(`${name} is not set on this deployment`);
  return url.replace(/\/+$/, '');
}
