import { z } from 'zod';

import { inOrder, transactionFilterFields } from './transaction-filters';

/** Which Plaid products to link with: `bank` for checking, savings and credit cards; `investments` for brokerages and 401(k)s. */
export const linkKindSchema = z.enum(['bank', 'investments']);
export type LinkKind = z.infer<typeof linkKindSchema>;

export const errorBodySchema = z.object({
  message: z.string(),
  /** Stable code for the UI to branch on, e.g. ITEM_NOT_FOUND. */
  code: z.string().optional(),
});
export type ErrorBody = z.infer<typeof errorBodySchema>;

/** What the web app gets back after linking. The full item is in getOverview. */
export const linkedItemSchema = z.object({
  itemId: z.string(),
  kind: linkKindSchema,
  institutionName: z.string().nullable(),
});
export type LinkedItem = z.infer<typeof linkedItemSchema>;

/**
 * - `ok`: working.
 * - `login_required`: the login broke (password change, MFA, revoked consent); needs a reconnect.
 * - `pending_expiration`: OAuth consent expires soon; reconnect before consentExpirationTime.
 * - `error`: any other Plaid item error, in `errorCode`.
 */
export const itemStatusSchema = z.enum([
  'ok',
  'login_required',
  'pending_expiration',
  'error',
]);
export type ItemStatus = z.infer<typeof itemStatusSchema>;

/** A linked item, without its access token. Times are ms since epoch. */
export const itemSummarySchema = z.object({
  itemId: z.string(),
  kind: linkKindSchema,
  institutionId: z.string().nullable(),
  institutionName: z.string().nullable(),
  status: itemStatusSchema,
  /** Plaid's error_code when status isn't `ok`. */
  errorCode: z.string().nullable(),
  /** When OAuth consent runs out, for institutions that have one. */
  consentExpirationTime: z.number().nullable(),
  linkedAt: z.number(),
  lastSyncedAt: z.number().nullable(),
});
export type ItemSummary = z.infer<typeof itemSummarySchema>;

/**
 * An account as of its item's last sync (Plaid's accounts.get). For depository and investment
 * accounts `current` is what's in them; for credit and loan accounts it's what's owed (positive).
 * Any balance can be missing.
 */
export const accountSchema = z.object({
  /** Plaid's account_id. A new one if the item is linked again. */
  accountId: z.string(),
  itemId: z.string(),
  institutionName: z.string().nullable(),
  name: z.string(),
  officialName: z.string().nullable(),
  /** The last 2-4 digits of the account number. */
  mask: z.string().nullable(),
  /** Plaid's type: depository, credit, loan, investment, brokerage or other. */
  type: z.string(),
  /** e.g. checking, credit card, 401k, mortgage. */
  subtype: z.string().nullable(),
  current: z.number().nullable(),
  available: z.number().nullable(),
  /** Credit limit, for credit accounts and lines of credit. */
  limit: z.number().nullable(),
  isoCurrencyCode: z.string().nullable(),
  /** For currencies ISO doesn't cover (e.g. crypto); isoCurrencyCode is null then. */
  unofficialCurrencyCode: z.string().nullable(),
  syncedAt: z.number(),
});
export type Account = z.infer<typeof accountSchema>;

/** Everything the web app shows: the user's items, oldest first, and their accounts. */
export const overviewSchema = z.object({
  items: itemSummarySchema.array(),
  accounts: accountSchema.array(),
});
export type Overview = z.infer<typeof overviewSchema>;

/** How one item's sync went. */
export const itemSyncResultSchema = z.object({
  itemId: z.string(),
  institutionName: z.string().nullable(),
  ok: z.boolean(),
  /** Plaid's error_code (e.g. ITEM_LOGIN_REQUIRED), or SYNC_FAILED for anything else. */
  errorCode: z.string().optional(),
});
export type ItemSyncResult = z.infer<typeof itemSyncResultSchema>;

/** One transaction from Plaid's transactions.sync. */
export const transactionSchema = z.object({
  transactionId: z.string(),
  itemId: z.string(),
  accountId: z.string(),
  /** Null if the account is gone. */
  accountName: z.string().nullable(),
  accountMask: z.string().nullable(),
  institutionName: z.string().nullable(),
  /** Plaid's sign: positive is money out of the account (a purchase), negative is money in. */
  amount: z.number(),
  isoCurrencyCode: z.string().nullable(),
  unofficialCurrencyCode: z.string().nullable(),
  /** YYYY-MM-DD: the posted date, or the transaction date while pending. */
  date: z.string(),
  name: z.string(),
  merchantName: z.string().nullable(),
  /** Plaid's personal_finance_category, e.g. FOOD_AND_DRINK / FOOD_AND_DRINK_COFFEE. */
  categoryPrimary: z.string().nullable(),
  categoryDetailed: z.string().nullable(),
  pending: z.boolean(),
  logoUrl: z.string().nullable(),
});
export type Transaction = z.infer<typeof transactionSchema>;

export const transactionsQuerySchema = z
  .object({
    ...transactionFilterFields,
    limit: z.coerce.number().int().min(1).max(500).default(100),
    /** `nextCursor` from the previous page, with the same filters. */
    cursor: z.string().min(1).optional(),
  })
  .refine(...inOrder);
export type TransactionsQuery = z.input<typeof transactionsQuerySchema>;

/** Newest first. */
export const transactionsPageSchema = z.object({
  transactions: transactionSchema.array(),
  /** Pass as `cursor` for the next (older) page; null on the last one. */
  nextCursor: z.string().nullable(),
});
export type TransactionsPage = z.infer<typeof transactionsPageSchema>;

/** A value on one UTC day (YYYY-MM-DD). */
export const historyPointSchema = z.object({
  date: z.string(),
  value: z.number(),
});
export type HistoryPoint = z.infer<typeof historyPointSchema>;

/**
 * Daily values from the balance snapshots, in USD (accounts in other currencies are left out), with
 * days between syncs filled with the last known balance. Each series starts on its first snapshot
 * and ends on the latest day any account has one.
 */
export const historySchema = z.object({
  /** Assets minus what's owed. */
  netWorth: historyPointSchema.array(),
  /** One per item, in the order they were linked. */
  items: z
    .object({
      itemId: z.string(),
      institutionName: z.string().nullable(),
      /**
       * Every account in it is a credit card or loan. `value` is the item's net value either way,
       * so what's owed is negative.
       */
      liability: z.boolean(),
      points: historyPointSchema.array(),
    })
    .array(),
});
export type History = z.infer<typeof historySchema>;
