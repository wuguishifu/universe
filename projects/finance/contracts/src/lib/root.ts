import { z } from 'zod';

import { oc } from './contract';
import {
  historySchema,
  itemSyncResultSchema,
  linkedItemSchema,
  linkKindSchema,
  overviewSchema,
  transactionsPageSchema,
  transactionsQuerySchema,
} from './items';
import { spendingQuerySchema, spendingSchema } from './spending';

const itemParams = z.object({ itemId: z.string().min(1) });
const itemNotFound = { ITEM_NOT_FOUND: { status: 404 } };

const linkTokenSchema = z.object({
  linkToken: z.string(),
  /** ISO timestamp; a link token lasts 4 hours. */
  expiration: z.string(),
});

/**
 * Every route needs `Authorization: Bearer <convex auth JWT>`; the user is whoever the token is for,
 * and gets a 403 without a `finance` grant. Behind Cloudflare Access, requests also need the
 * Access service token headers.
 *
 * getOverview, getTransactions and getSpending also take the service's API_TOKEN, with the user it's
 * for in ACTING_USER_HEADER.
 *
 * An error from Plaid is a 502 with Plaid's own error_code as its code, so those aren't declared.
 */
export const financeRootRouter = oc.prefix('/api').router({
  getOverview: oc
    .route({
      method: 'GET',
      path: '/overview',
      description:
        "The user's items (without their access tokens) and accounts, as of the last sync.",
    })
    .output(overviewSchema),
  getTransactions: oc
    .route({
      method: 'GET',
      path: '/transactions',
      description:
        "The user's transactions, newest first, a page at a time. Bank and credit items only.",
    })
    .input(z.object({ query: transactionsQuerySchema }))
    .output(transactionsPageSchema)
    .errors({ INVALID_CURSOR: { status: 400 } }),
  getSpending: oc
    .route({
      method: 'GET',
      path: '/spending',
      description:
        'What the user spent, in total and optionally grouped, without transfers, card payments and income. Bank and credit items only.',
    })
    .input(z.object({ query: spendingQuerySchema }))
    .output(spendingSchema),
  getHistory: oc
    .route({
      method: 'GET',
      path: '/history',
      description:
        "Net worth and each item's value per day, from the balance snapshots.",
    })
    .output(historySchema),
  createLinkToken: oc
    .route({
      method: 'POST',
      path: '/link-token',
      description: 'A Plaid Link token for linking a new institution.',
    })
    .input(z.object({ body: z.object({ kind: linkKindSchema }) }))
    .output(linkTokenSchema),
  exchangePublicToken: oc
    .route({
      method: 'POST',
      path: '/items',
      successStatus: 201,
      description:
        "Exchanges Link's public token for an access token and saves the item, encrypted.",
    })
    .input(
      z.object({
        body: z.object({
          publicToken: z.string().min(1),
          kind: linkKindSchema,
        }),
      }),
    )
    .output(linkedItemSchema)
    .errors({ ITEM_BELONGS_TO_ANOTHER_USER: { status: 409 } }),
  createUpdateLinkToken: oc
    .route({
      method: 'POST',
      path: '/items/{itemId}/link-token',
      description:
        "A Plaid Link token in update mode, for one of the user's items: to fix a broken login or renew expiring consent, or, with `accountSelection`, to add or remove the item's accounts.",
    })
    .input(
      z.object({
        params: itemParams,
        body: z.object({ accountSelection: z.boolean().default(false) }),
      }),
    )
    .output(linkTokenSchema)
    .errors(itemNotFound),
  completeUpdate: oc
    .route({
      method: 'POST',
      path: '/items/{itemId}/update',
      description:
        "Call after Link in update mode succeeds. Reloads the item from Plaid (status, consent expiry, products), then syncs it. The access token doesn't change, so there's nothing to exchange.",
    })
    .input(z.object({ params: itemParams }))
    .output(itemSyncResultSchema)
    .errors(itemNotFound),
  removeItem: oc
    .route({
      method: 'DELETE',
      path: '/items/{itemId}',
      description:
        'Removes the item at Plaid (which stops billing for it) and deletes it with its accounts and balance history.',
    })
    .input(z.object({ params: itemParams }))
    .output(z.object({ itemId: z.string() }))
    .errors(itemNotFound),
  syncItems: oc
    .route({
      method: 'POST',
      path: '/sync',
      description:
        "Refreshes the user's accounts and balances from Plaid (accounts.get, which is free).",
    })
    .output(z.object({ items: itemSyncResultSchema.array() })),
});
