import { appQuery } from '../access/functions';

/** memories-web's functions. Everything here needs a grant for `memories`. */
const memoriesQuery = appQuery('memories');

/**
 * Everyone with an account who can use memories, for an album's owner to choose who to share it
 * with: memories-service keeps members by user ID. `name` is their display name, else their email.
 * Sorted by name; people invited who haven't signed up yet are left out, since they have no ID.
 */
export const list = memoriesQuery({
  args: {},
  handler: async (ctx) => {
    const grants = await ctx.db
      .query('accessGrants')
      .withIndex('by_app', (q) => q.eq('app', 'memories'))
      .collect();
    const people = await Promise.all(
      grants.map(async (grant) => {
        const user = await ctx.db
          .query('users')
          .withIndex('email', (q) => q.eq('email', grant.email))
          .first();
        return user
          ? {
              userId: user._id,
              name: user.displayName ?? grant.email,
              email: grant.email,
            }
          : null;
      }),
    );
    return people
      .filter((person) => person !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});
