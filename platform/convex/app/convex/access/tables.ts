import { defineTable } from 'convex/server';
import { v } from 'convex/values';

import { appValidator, requestableAppValidator } from './apps';

export const requestStatusValidator = v.union(
  v.literal('pending'),
  v.literal('declined'),
);

export const accessTables = {
  /**
   * Who may use which app. Keyed by email rather than user so someone can be invited before they
   * have an account: signing up needs at least one grant, and each app's functions check for their
   * own (./helpers.ts). Managed in admin-web.
   */
  accessGrants: defineTable({
    /** Normalized (trimmed, lowercase), the same as `users.email`. */
    email: v.string(),
    app: appValidator,
    grantedAt: v.number(),
    /** Unset for grants made from the CLI (internal.access.internal.grant). */
    grantedBy: v.optional(v.id('users')),
  })
    .index('by_email_app', ['email', 'app'])
    .index('by_app', ['app']),

  /**
   * People asking for a grant (./requests.ts), until an admin approves them in admin-web, which
   * replaces the request with the grant. A declined one stays, so asking again does nothing.
   */
  accessRequests: defineTable({
    /** Normalized, as in `accessGrants`. Not verified: signing up does that. */
    email: v.string(),
    app: requestableAppValidator,
    /** Who they say they are. */
    note: v.optional(v.string()),
    status: requestStatusValidator,
    requestedAt: v.number(),
    /** When admins were emailed about it. Unset if they weren't (./requestEmails.ts). */
    notifiedAt: v.optional(v.number()),
  })
    .index('by_email_app', ['email', 'app'])
    .index('by_app_status', ['app', 'status'])
    .index('by_status_requestedAt', ['status', 'requestedAt'])
    .index('by_status_notifiedAt', ['status', 'notifiedAt']),

  /** Codes that sign a desktop app in from the browser, until they're used (./desktopSignIn.ts). */
  desktopSignIns: defineTable({
    userId: v.id('users'),
    /** The base64url SHA-256 of the verifier the app keeps. */
    challenge: v.string(),
    expiresAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_expiry', ['expiresAt']),
};
