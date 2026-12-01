import { z } from 'zod';

import { c } from './contract';
import {
  errorBodySchema,
  itemSyncResultSchema,
  linkedItemSchema,
  historySchema,
  linkKindSchema,
  overviewSchema,
  transactionsPageSchema,
  transactionsQuerySchema,
} from './items';

/**
 * Every route needs `Authorization: Bearer <convex auth JWT>`; the user is whoever the token is for,
 * and gets a 403 without a `finance` grant. Through the Cloudflare tunnel, requests also need the
 * Access service token headers.
 */
const errorResponses = {
  400: errorBodySchema,
  401: errorBodySchema,
  403: errorBodySchema,
  404: errorBodySchema,
  409: errorBodySchema,
  502: errorBodySchema,
} as const;

export const financeRootRouter = c.router(
  {
    getOverview: {
      method: 'GET',
      path: '/overview',
      description:
        "The user's items (without their access tokens) and accounts, as of the last sync.",
      responses: {
        200: overviewSchema,
        ...errorResponses,
      },
    },
    getTransactions: {
      method: 'GET',
      path: '/transactions',
      description:
        "The user's transactions, newest first, a page at a time. Bank and credit items only.",
      query: transactionsQuerySchema,
      responses: {
        200: transactionsPageSchema,
        ...errorResponses,
      },
    },
    getHistory: {
      method: 'GET',
      path: '/history',
      description:
        "Net worth and each item's value per day, from the balance snapshots.",
      responses: {
        200: historySchema,
        ...errorResponses,
      },
    },
    createLinkToken: {
      method: 'POST',
      path: '/link-token',
      description: 'A Plaid Link token for linking a new institution.',
      body: z.object({ kind: linkKindSchema }),
      responses: {
        200: z.object({
          linkToken: z.string(),
          /** ISO timestamp; a link token lasts 4 hours. */
          expiration: z.string(),
        }),
        ...errorResponses,
      },
    },
    exchangePublicToken: {
      method: 'POST',
      path: '/items',
      description:
        "Exchanges Link's public token for an access token and saves the item, encrypted.",
      body: z.object({ publicToken: z.string().min(1), kind: linkKindSchema }),
      responses: {
        201: linkedItemSchema,
        ...errorResponses,
      },
    },
    createUpdateLinkToken: {
      method: 'POST',
      path: '/items/:itemId/link-token',
      description:
        "A Plaid Link token in update mode, for one of the user's items: to fix a broken login or renew expiring consent, or, with `accountSelection`, to add or remove the item's accounts.",
      pathParams: z.object({ itemId: z.string().min(1) }),
      body: z.object({ accountSelection: z.boolean().default(false) }),
      responses: {
        200: z.object({
          linkToken: z.string(),
          /** ISO timestamp; a link token lasts 4 hours. */
          expiration: z.string(),
        }),
        ...errorResponses,
      },
    },
    completeUpdate: {
      method: 'POST',
      path: '/items/:itemId/update',
      description:
        "Call after Link in update mode succeeds. Reloads the item from Plaid (status, consent expiry, products), then syncs it. The access token doesn't change, so there's nothing to exchange.",
      pathParams: z.object({ itemId: z.string().min(1) }),
      body: c.noBody(),
      responses: {
        200: itemSyncResultSchema,
        ...errorResponses,
      },
    },
    removeItem: {
      method: 'DELETE',
      path: '/items/:itemId',
      description:
        'Removes the item at Plaid (which stops billing for it) and deletes it with its accounts and balance history.',
      pathParams: z.object({ itemId: z.string().min(1) }),
      body: c.noBody(),
      responses: {
        200: z.object({ itemId: z.string() }),
        ...errorResponses,
      },
    },
    syncItems: {
      method: 'POST',
      path: '/sync',
      description:
        "Refreshes the user's accounts and balances from Plaid (accounts.get, which is free).",
      body: c.noBody(),
      responses: {
        200: z.object({ items: itemSyncResultSchema.array() }),
        ...errorResponses,
      },
    },
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
