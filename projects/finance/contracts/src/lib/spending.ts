import { z } from 'zod';

import { itemStatusSchema } from './items';
import { inOrder, transactionFilterFields } from './transaction-filters';

/**
 * - `category`: Plaid's primary category, e.g. FOOD_AND_DRINK.
 * - `detailedCategory`: Plaid's detailed category, e.g. FOOD_AND_DRINK_COFFEE.
 * - `merchant`: the merchant, or the transaction's name when Plaid didn't recognize one.
 * - `account`: the account id.
 * - `month`: YYYY-MM.
 */
export const spendingGroupSchema = z.enum([
  'category',
  'detailedCategory',
  'merchant',
  'account',
  'month',
]);
export type SpendingGroup = z.infer<typeof spendingGroupSchema>;

export const spendingQuerySchema = z
  .object({
    ...transactionFilterFields,
    groupBy: spendingGroupSchema.optional(),
    /** The most groups to return; `omittedGroups` counts the rest. */
    limit: z.coerce.number().int().min(1).max(500).default(50),
  })
  .refine(...inOrder);
export type SpendingQuery = z.input<typeof spendingQuerySchema>;

const amountSchema = z.object({
  /** ISO code, or Plaid's unofficial one. Amounts in different currencies are never added up. */
  currency: z.string().nullable(),
  /** Money out is positive. */
  amount: z.number(),
  transactions: z.number(),
});

/**
 * What the user spent: money out, less refunds. Money that only moved isn't spending and is left
 * out, which `notCounted` accounts for (see finance-service's spending.ts for the rules).
 */
export const spendingSchema = z.object({
  /** One per currency. Empty when nothing matched. */
  totals: amountSchema.array(),
  /**
   * With `groupBy`: the largest, largest first; or by month, the latest, oldest first. `key` is null for transactions
   * without a category.
   */
  groups: amountSchema
    .extend({
      key: z.string().nullable(),
      /** The account's name, when grouped by account and it still exists. */
      label: z.string().nullable(),
    })
    .array(),
  omittedGroups: z.number(),
  /**
   * Matching transactions that weren't counted, by detailed category: transfers, card payments,
   * income. Money out is positive and money in negative.
   */
  notCounted: amountSchema.extend({ category: z.string().nullable() }).array(),
  /** How far the data goes, for each connection with transactions, whatever the filters. */
  coverage: z
    .object({
      institutionName: z.string().nullable(),
      status: itemStatusSchema,
      /** YYYY-MM-DD. Null without transactions. Spending before it isn't known. */
      earliestTransaction: z.string().nullable(),
      /**
       * ISO timestamp of the last sync that got its transactions. Later spending may be missing.
       * Null if that isn't known, until the next one.
       */
      transactionsSyncedAt: z.string().nullable(),
    })
    .array(),
});
export type Spending = z.infer<typeof spendingSchema>;
