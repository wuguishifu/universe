import { ConvexError, v } from 'convex/values';

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

import { APP_LABELS, APPS, appValidator } from './apps';
import { appMutation, appQuery } from './functions';
import { normalizeEmail, type Viewer } from './helpers';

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
    const granted = new Set(existing.map((grant) => grant.app));
    for (const app of wanted) {
      if (granted.has(app)) continue;
      await ctx.db.insert('accessGrants', {
        email,
        app,
        grantedAt: Date.now(),
        grantedBy: ctx.viewer.userId,
      });
    }
  },
});

/**
 * Takes someone out entirely: revokes every grant for `email` and deletes its account (and
 * `userId`, for an account without an email). The email can be invited again afterwards.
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

function validEmail(value: string): string {
  const email = normalizeEmail(value);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ConvexError({ code: 'invalid_email' as const });
  }
  return email;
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
