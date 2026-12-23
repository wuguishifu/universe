import {
  boolean,
  date,
  index,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

/**
 * finance-service's data: Plaid items, their accounts and daily balance history. Only
 * finance-service reads or writes it; finance-web goes through the service. See
 * projects/finance/LINK.md.
 */
export const financePgSchema = pgSchema('finance');

/** Which Plaid products an item was linked with (see finance-service's link-products.ts). */
export const FINANCE_LINK_KINDS = ['bank', 'investments'] as const;

/**
 * - `ok`: working.
 * - `login_required`: the login broke (password change, MFA, revoked consent); needs a reconnect.
 * - `pending_expiration`: OAuth consent expires soon; reconnect before consent_expires_at.
 * - `error`: any other Plaid item error, in `error_code`.
 */
export const FINANCE_ITEM_STATUSES = [
  'ok',
  'login_required',
  'pending_expiration',
  'error',
] as const;

/** Arbitrary precision, read back as JS numbers. Plaid sends balances as doubles. */
const money = (name: string) => numeric(name, { mode: 'number' });

/**
 * Plaid's balances. For depository and investment accounts `current` is what's in them; for credit
 * and loan accounts it's what's owed (positive). Any of them can be missing.
 */
const balanceColumns = () => ({
  current: money('current'),
  available: money('available'),
  /** Credit limit, for credit accounts and lines of credit. */
  limit: money('credit_limit'),
  isoCurrencyCode: text('iso_currency_code'),
  /** For currencies ISO doesn't cover (e.g. crypto); iso_currency_code is null then. */
  unofficialCurrencyCode: text('unofficial_currency_code'),
});

/** A Plaid item: one login at one institution, which can hold several accounts. */
export const financeItems = financePgSchema.table(
  'items',
  {
    /** Plaid's item_id. Unique across users. */
    itemId: text('item_id').primaryKey(),
    /** The Convex Auth user (`users` id) who linked it. */
    userId: text('user_id').notNull(),
    kind: text('kind', { enum: FINANCE_LINK_KINDS }).notNull(),
    institutionId: text('institution_id'),
    institutionName: text('institution_name'),
    /** The products Plaid enabled on the item, which are the ones we can call. */
    products: text('products').array().notNull(),
    /**
     * AES-256-GCM, bound to user_id and item_id (finance-service's token-cipher.ts). Only
     * finance-service has the key.
     */
    encryptedAccessToken: text('encrypted_access_token').notNull(),
    status: text('status', { enum: FINANCE_ITEM_STATUSES })
      .notNull()
      .default('ok'),
    /** Plaid's error_code when status isn't `ok`. */
    errorCode: text('error_code'),
    /** When OAuth consent runs out, for institutions that have one. */
    consentExpiresAt: timestamp('consent_expires_at', { withTimezone: true }),
    /** Where transactions.sync left off. Null until the first sync with transactions. */
    transactionsCursor: text('transactions_cursor'),
    linkedAt: timestamp('linked_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    /**
     * The last sync that also got the item's transactions. Older than last_synced_at when getting
     * them failed, which doesn't fail the rest of the sync.
     */
    transactionsSyncedAt: timestamp('transactions_synced_at', {
      withTimezone: true,
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index('items_user_id_idx').on(table.userId)],
);

/** An account in an item, as of the item's last sync (Plaid's accounts.get). */
export const financeAccounts = financePgSchema.table(
  'accounts',
  {
    /** Plaid's account_id. A new one if the item is linked again. */
    accountId: text('account_id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => financeItems.itemId, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    officialName: text('official_name'),
    /** The last 2-4 digits of the account number. */
    mask: text('mask'),
    /** Plaid's type: depository, credit, loan, investment, brokerage or other. */
    type: text('type').notNull(),
    /** e.g. checking, credit card, 401k, mortgage. */
    subtype: text('subtype'),
    ...balanceColumns(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('accounts_item_id_idx').on(table.itemId)],
);

/**
 * Each account's balance once per day (UTC), overwritten by later syncs that day. Plaid only gives
 * current balances, so this is the only history there will be. Kept when Plaid stops returning
 * the account, so it references the item rather than the account.
 */
export const financeBalanceSnapshots = financePgSchema.table(
  'balance_snapshots',
  {
    accountId: text('account_id').notNull(),
    itemId: text('item_id')
      .notNull()
      .references(() => financeItems.itemId, { onDelete: 'cascade' }),
    /** UTC. */
    date: date('date', { mode: 'string' }).notNull(),
    /**
     * The account's Plaid type at the time, which says whether the balance is owed. Null only for
     * snapshots from before this column (backfilled where the account still existed).
     */
    type: text('type'),
    ...balanceColumns(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.date] }),
    index('balance_snapshots_item_id_idx').on(table.itemId),
  ],
);

/**
 * Transactions from Plaid's transactions.sync, for items with the `transactions` product. Plaid
 * replaces a pending transaction with a new posted one (and a removal), so ids aren't stable
 * across that change.
 */
export const financeTransactions = financePgSchema.table(
  'transactions',
  {
    /** Plaid's transaction_id. */
    transactionId: text('transaction_id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => financeItems.itemId, { onDelete: 'cascade' }),
    /** Not a foreign key: the account can go away while its history stays. */
    accountId: text('account_id').notNull(),
    /** Plaid's sign: positive is money out of the account (a purchase), negative is money in. */
    amount: money('amount').notNull(),
    isoCurrencyCode: text('iso_currency_code'),
    unofficialCurrencyCode: text('unofficial_currency_code'),
    /** The posted date, or the transaction date while pending. */
    date: date('date', { mode: 'string' }).notNull(),
    authorizedDate: date('authorized_date', { mode: 'string' }),
    name: text('name').notNull(),
    merchantName: text('merchant_name'),
    /** Plaid's personal_finance_category, e.g. FOOD_AND_DRINK / FOOD_AND_DRINK_COFFEE. */
    categoryPrimary: text('category_primary'),
    categoryDetailed: text('category_detailed'),
    /** online, in store or other. */
    paymentChannel: text('payment_channel'),
    pending: boolean('pending').notNull(),
    /** For a posted transaction, the pending one it replaced. */
    pendingTransactionId: text('pending_transaction_id'),
    logoUrl: text('logo_url'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('transactions_item_id_idx').on(table.itemId),
    index('transactions_date_idx').on(
      table.date.desc(),
      table.transactionId.desc(),
    ),
    index('transactions_account_id_date_idx').on(
      table.accountId,
      table.date.desc(),
    ),
  ],
);

export const financeSchema = {
  items: financeItems,
  accounts: financeAccounts,
  balanceSnapshots: financeBalanceSnapshots,
  transactions: financeTransactions,
};
