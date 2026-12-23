/**
 * Who a call made with finance-service's API_TOKEN is for: a Convex `users` id. Calls with a user's
 * own token don't need it, and it's ignored on them.
 */
export const ACTING_USER_HEADER = 'x-acting-user-id';
