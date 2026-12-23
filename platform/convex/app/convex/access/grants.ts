import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

import type { App } from './apps';
import { findGrant } from './helpers';

/**
 * Lets `email` (normalized) use `app`, if it can't already, and clears its request for it, which
 * this answers. `grantedBy` is unset from the CLI.
 */
export async function grantApp(
  ctx: MutationCtx,
  { email, app, grantedBy }: GrantArgs,
): Promise<Id<'accessGrants'>> {
  const requests = await ctx.db
    .query('accessRequests')
    // Not every app can be requested, but one that can't just has no requests.
    .withIndex('by_email_app', (q) => q.eq('email', email))
    .collect();
  for (const request of requests) {
    if (request.app === app) await ctx.db.delete('accessRequests', request._id);
  }
  const existing = await findGrant(ctx, email, app);
  if (existing) return existing._id;
  return await ctx.db.insert('accessGrants', {
    email,
    app,
    grantedAt: Date.now(),
    grantedBy,
  });
}

type GrantArgs = { email: string; app: App; grantedBy?: Id<'users'> };
