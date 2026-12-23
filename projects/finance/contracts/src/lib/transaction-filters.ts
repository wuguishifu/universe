import { z } from 'zod';

/** Query params that narrow down transactions. All of them have to match. */
export const transactionFilterFields = {
  accountId: z.string().min(1).optional(),
  /** YYYY-MM-DD, inclusive. */
  from: z.iso.date().optional(),
  /** YYYY-MM-DD, inclusive. */
  to: z.iso.date().optional(),
  /** Plaid's primary or detailed category, e.g. FOOD_AND_DRINK or FOOD_AND_DRINK_COFFEE. */
  category: z.string().min(1).optional(),
  /** Part of the merchant or transaction name, in any case. */
  search: z.string().trim().min(1).optional(),
};

const filtersSchema = z.object(transactionFilterFields);
export type TransactionFilters = z.infer<typeof filtersSchema>;

/** For `.refine()`: `from` isn't after `to`. */
export const inOrder: [
  (query: { from?: string; to?: string }) => boolean,
  { message: string; path: string[] },
] = [
  ({ from, to }) => !from || !to || from <= to,
  { message: '`from` is after `to`', path: ['from'] },
];
