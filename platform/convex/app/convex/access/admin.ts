import { ConvexError, v } from 'convex/values';

import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

import { APP_LABELS, APPS, appValidator } from './apps';
import { appMutation, appQuery } from './functions';
import { grantApp } from './grants';
import { normalizeEmail, validEmail, type Viewer } from './helpers';
import { matchesSearch, pageOf } from './requestSearch';
import { requestStatusValidator } from './tables';

/** admin-web's functions. Everything here needs a grant for `admin`. */
const adminQuery = appQuery('admin');
const adminMutation = appMutation('admin');

/**
 * Everyone admin-web manages: every account, and every invited email that has no account yet,
 * with the apps each can use. Sorted by email; accounts without an email come last.
 */
export const users = adminQuery({
  args: {},
  handler: async (ctx) => {
    const [accounts, grants] = await Promise.all([
      ctx.db.query('users').collect(),
      ctx.db.query('accessGrants').collect(),
    ]);
    const grantsByEmail = new Map<string, Doc<'accessGrants'>[]>();
    for (const grant of grants) {
      grantsByEmail.set(grant.email, [
        ...(grantsByEmail.get(grant.email) ?? []),
        grant,
      ]);
    }
    const accountsByEmail = new Map(
      accounts.flatMap((user) => (user.email ? [[user.email, user]] : [])),
    );
    const emails = new Set([
      ...accountsByEmail.keys(),
      ...grantsByEmail.keys(),
    ]);

    const people = [...emails].map((email) =>
      person(
        ctx.viewer,
        email,
        accountsByEmail.get(email),
        grantsByEmail.get(email) ?? [],
      ),
    );
    people.sort((a, b) => (a.email ?? '').localeCompare(b.email ?? ''));
    const withoutEmail = accounts
      .filter((user) => !user.email)
      .map((user) => person(ctx.viewer, null, user, []));

    return {
      apps: APPS.map((app) => ({ app, label: APP_LABELS[app] })),
      users: [...people, ...withoutEmail],
    };
  },
});

/**
 * Sets exactly which apps `email` can use, granting what's missing and revoking the rest. Takes
 * effect immediately: every app checks grants on each request. Someone left with no grants keeps
 * their account, but can't sign in again.
 */
export const setAccess = adminMutation({
  args: { email: v.string(), apps: v.array(appValidator) },
  handler: async (ctx, { email: rawEmail, apps }) => {
    const email = validEmail(rawEmail);
    const wanted = new Set(apps);
    if (email === ctx.viewer.email && !wanted.has('admin')) {
      throw new ConvexError({ code: 'cannot_revoke_own_admin' as const });
    }
    const existing = await grantsFor(ctx, email);
    for (const grant of existing) {
      if (!wanted.has(grant.app))
        await ctx.db.delete('accessGrants', grant._id);
    }
    for (const app of wanted) {
      await grantApp(ctx, { email, app, grantedBy: ctx.viewer.userId });
    }
  },
});

const REQUESTS_PER_PAGE = 20;

/**
 * The most requests with one status to search through. Pending ones are capped well below this
 * (./requests.ts), and it takes this many declines before the oldest stop showing up.
 */
const MAX_REQUESTS = 2000;

/**
 * A page of the requests for access (./requests.ts) that match `search`: the pending ones, longest
 * waiting first, or the declined ones, newest first. `totals` has how many match with each status.
 */
export const requests = adminQuery({
  args: {
    status: requestStatusValidator,
    search: v.string(),
    page: v.number(),
  },
  handler: async (ctx, { status, search, page }) => {
    const matching = async (
      wanted: Doc<'accessRequests'>['status'],
      order: 'asc' | 'desc',
    ) => {
      const all = await ctx.db
        .query('accessRequests')
        .withIndex('by_status_requestedAt', (q) => q.eq('status', wanted))
        .order(order)
        .take(MAX_REQUESTS);
      return all.filter((request) => matchesSearch(request, search));
    };
    const [pending, declined] = await Promise.all([
      matching('pending', 'asc'),
      matching('declined', 'desc'),
    ]);
    const current = pageOf(
      status === 'pending' ? pending : declined,
      page,
      REQUESTS_PER_PAGE,
    );
    return {
      status,
      page: current.page,
      pages: current.pages,
      totals: { pending: pending.length, declined: declined.length },
      requests: await Promise.all(
        current.items.map(async (request) => ({
          id: request._id,
          email: request.email,
          appLabel: APP_LABELS[request.app],
          note: request.note ?? null,
          requestedAt: request.requestedAt,
          /** Whether they already use another app, or did. */
          hasAccount: (await accountFor(ctx, request.email)) !== null,
        })),
      ),
    };
  },
});

/** How many requests are waiting for an answer. */
export const pendingRequestCount = adminQuery({
  args: {},
  handler: async (ctx) => {
    const pending = await ctx.db
      .query('accessRequests')
      .withIndex('by_status_requestedAt', (q) => q.eq('status', 'pending'))
      .take(MAX_REQUESTS);
    return pending.length;
  },
});

/**
 * Gives someone the app they asked for, on top of any they have, and emails them. Works on a
 * declined request too. Does nothing if the request is gone: another admin got to it.
 */
export const approveRequest = adminMutation({
  args: { requestId: v.id('accessRequests') },
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get('accessRequests', requestId);
    if (!request) return;
    const { email, app } = request;
    await grantApp(ctx, { email, app, grantedBy: ctx.viewer.userId });
    // Scheduled, so failing to send it doesn't undo the grant.
    await ctx.scheduler.runAfter(0, internal.access.requestEmails.approved, {
      email,
      app,
      hasAccount: (await accountFor(ctx, email)) !== null,
    });
  },
});

/** Turns a request down. They aren't told, and asking again does nothing. */
export const declineRequest = adminMutation({
  args: { requestId: v.id('accessRequests') },
  handler: async (ctx, { requestId }) => {
    if (!(await ctx.db.get('accessRequests', requestId))) return;
    await ctx.db.patch('accessRequests', requestId, { status: 'declined' });
  },
});

/**
 * Takes someone out entirely: revokes every grant for `email` and deletes its requests and its
 * account (and `userId`, for an account without an email). The email can be invited, or ask for
 * access, again afterwards.
 */
export const removeUser = adminMutation({
  args: {
    email: v.optional(v.string()),
    userId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const email = args.email === undefined ? null : normalizeEmail(args.email);
    if (email === ctx.viewer.email || args.userId === ctx.viewer.userId) {
      throw new ConvexError({ code: 'cannot_delete_self' as const });
    }
    const userIds = new Set<Id<'users'>>(args.userId ? [args.userId] : []);
    if (email) {
      for (const grant of await grantsFor(ctx, email)) {
        await ctx.db.delete('accessGrants', grant._id);
      }
      const asked = await ctx.db
        .query('accessRequests')
        .withIndex('by_email_app', (q) => q.eq('email', email))
        .collect();
      for (const request of asked) {
        await ctx.db.delete('accessRequests', request._id);
      }
      const accounts = await ctx.db
        .query('users')
        .withIndex('email', (q) => q.eq('email', email))
        .collect();
      for (const account of accounts) userIds.add(account._id);
    }
    for (const userId of userIds) await deleteAccount(ctx, userId);
  },
});

/**
 * Deletes an account and everything Convex Auth keeps for it, signing it out everywhere (an issued
 * JWT still verifies until it expires, but it no longer resolves to a user). App data that
 * references the user (by `userId`) isn't touched: delete that first.
 */
async function deleteAccount(ctx: MutationCtx, userId: Id<'users'>) {
  const accounts = await ctx.db
    .query('authAccounts')
    .withIndex('userIdAndProvider', (q) => q.eq('userId', userId))
    .collect();
  for (const account of accounts) {
    await deleteAll(
      ctx,
      'authVerificationCodes',
      await ctx.db
        .query('authVerificationCodes')
        .withIndex('accountId', (q) => q.eq('accountId', account._id))
        .collect(),
    );
    await ctx.db.delete('authAccounts', account._id);
  }
  const sessions = await ctx.db
    .query('authSessions')
    .withIndex('userId', (q) => q.eq('userId', userId))
    .collect();
  for (const session of sessions) {
    await deleteAll(
      ctx,
      'authRefreshTokens',
      await ctx.db
        .query('authRefreshTokens')
        .withIndex('sessionId', (q) => q.eq('sessionId', session._id))
        .collect(),
    );
    await ctx.db.delete('authSessions', session._id);
  }
  if (await ctx.db.get('users', userId)) {
    await ctx.db.delete('users', userId);
  }
}

type AccountState = 'none' | 'unverified' | 'verified';

function accountState(user: Doc<'users'> | undefined): AccountState {
  if (!user) return 'none';
  return user.emailVerificationTime === undefined ? 'unverified' : 'verified';
}

function person(
  viewer: Viewer,
  email: string | null,
  user: Doc<'users'> | undefined,
  grants: Doc<'accessGrants'>[],
) {
  const apps = new Set(grants.map((grant) => grant.app));
  return {
    email,
    userId: user?._id ?? null,
    account: accountState(user),
    joinedAt: user?._creationTime ?? null,
    /** When the first grant still in place was made. */
    invitedAt:
      grants.length > 0
        ? Math.min(...grants.map((grant) => grant.grantedAt))
        : null,
    /** In APPS order. */
    apps: APPS.filter((app) => apps.has(app)),
    isYou:
      user?._id === viewer.userId || (email !== null && email === viewer.email),
  };
}

async function accountFor(
  ctx: QueryCtx,
  email: string,
): Promise<Doc<'users'> | null> {
  return await ctx.db
    .query('users')
    .withIndex('email', (q) => q.eq('email', email))
    .first();
}

async function grantsFor(
  ctx: QueryCtx,
  email: string,
): Promise<Doc<'accessGrants'>[]> {
  return await ctx.db
    .query('accessGrants')
    .withIndex('by_email_app', (q) => q.eq('email', email))
    .collect();
}

async function deleteAll<
  Table extends 'authVerificationCodes' | 'authRefreshTokens',
>(ctx: MutationCtx, table: Table, docs: { _id: Id<Table> }[]) {
  for (const doc of docs) {
    await ctx.db.delete(table, doc._id);
  }
}
