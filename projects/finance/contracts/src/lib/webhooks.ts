import { z } from 'zod';

import { c } from './contract';
import { errorBodySchema } from './items';

/** The fields finance-service reads from a Plaid webhook. Plaid's other fields are kept as sent. */
export type PlaidWebhook = z.infer<typeof plaidWebhookSchema>;
export const plaidWebhookSchema = z.looseObject({
  /** e.g. `TRANSACTIONS`, `HOLDINGS`, `ITEM` */
  webhook_type: z.string(),
  /** e.g. `SYNC_UPDATES_AVAILABLE`, `DEFAULT_UPDATE`, `ERROR` */
  webhook_code: z.string(),
  /** Missing on webhooks that aren't about an item. */
  item_id: z.string().optional(),
});

/**
 * Called by Plaid, not by finance-web, so there's no Convex token: each webhook is checked against
 * Plaid's signature (the `Plaid-Verification` header) instead.
 */
export const financeWebhooksRouter = c.router(
  {
    plaid: {
      method: 'POST',
      path: '/webhooks/plaid',
      description:
        "Plaid's webhooks for every item. Answers once the signature checks out; the sync it starts runs afterwards, since Plaid only waits 10 seconds.",
      body: plaidWebhookSchema,
      responses: {
        200: z.object({ received: z.literal(true) }),
        401: errorBodySchema,
      },
    },
  },
  {
    pathPrefix: '/api',
    strictStatusCodes: true,
  },
);
