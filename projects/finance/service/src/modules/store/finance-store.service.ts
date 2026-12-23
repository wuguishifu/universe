import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  min,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type {
  History,
  ItemSummary,
  LinkedItem,
  LinkKind,
  Overview,
  Spending,
  SpendingGroup,
  TransactionFilters,
  TransactionsPage,
} from '@projects/finance-contracts';
import {
  financeAccounts,
  financeBalanceSnapshots,
  financeItems,
  financeTransactions,
} from '@projects/finance-db-schema';

import { ItemsError } from '../items/items.errors';

import { buildHistory } from './history';
import { summarizeSpending } from './spending';

type ItemRow = typeof financeItems.$inferSelect;

export type LinkedItemInput = {
  userId: string;
  itemId: string;
  kind: LinkKind;
  institutionId: string | null;
  institutionName: string | null;
  products: string[];
  encryptedAccessToken: string;
  consentExpiresAt: Date | null;
};

export type ItemToSync = Pick<
  ItemRow,
  | 'userId'
  | 'itemId'
  | 'institutionName'
  | 'encryptedAccessToken'
  | 'products'
  | 'transactionsCursor'
>;

/** An account from Plaid's accounts.get. */
export type SyncedAccount = {
  accountId: string;
  name: string;
  officialName: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  current: number | null;
  available: number | null;
  limit: number | null;
  isoCurrencyCode: string | null;
  unofficialCurrencyCode: string | null;
};

/** A transaction from Plaid's transactions.sync. */
export type SyncedTransaction = Omit<
  typeof financeTransactions.$inferInsert,
  'itemId' | 'updatedAt'
>;

/** What transactions.sync returned since the item's cursor, every page of it. */
export type TransactionsUpdate = {
  /** Added and modified: both are upserted. */
  upserted: SyncedTransaction[];
  removed: string[];
  /** Where to start next time. */
  cursor: string;
};

/** Rows per insert, well under Postgres's 65535 parameters. */
const INSERT_BATCH = 1000;

const itemToSyncColumns = {
  userId: financeItems.userId,
  itemId: financeItems.itemId,
  institutionName: financeItems.institutionName,
  encryptedAccessToken: financeItems.encryptedAccessToken,
  products: financeItems.products,
  transactionsCursor: financeItems.transactionsCursor,
};

/** The value an `ON CONFLICT DO UPDATE` would have inserted into `column`. */
const excluded = (column: PgColumn) => sql.raw(`excluded."${column.name}"`);

const itemNotFound = () =>
  new ItemsError(404, 'ITEM_NOT_FOUND', 'No such item');

/**
 * finance's tables in Postgres (`@projects/finance-db-schema`). Every method is scoped
 * to a user, and another user's item is reported as not found, so item IDs can't be probed.
 */
@Injectable()
export class FinanceStoreService {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** The user's items (without their tokens), oldest first, and their accounts. */
  async getOverview(userId: string): Promise<Overview> {
    const [items, accounts] = await Promise.all([
      this.db
        .select()
        .from(financeItems)
        .where(eq(financeItems.userId, userId))
        .orderBy(asc(financeItems.linkedAt)),
      this.db
        .select({
          account: financeAccounts,
          institutionName: financeItems.institutionName,
        })
        .from(financeAccounts)
        .innerJoin(
          financeItems,
          eq(financeAccounts.itemId, financeItems.itemId),
        )
        .where(eq(financeItems.userId, userId)),
    ]);

    return {
      items: items.map(toSummary),
      accounts: accounts.map(({ account, institutionName }) => ({
        ...account,
        institutionName,
        syncedAt: account.syncedAt.getTime(),
      })),
    };
  }

  /**
   * Saves an item after Plaid Link. Linking the same item again (update mode) replaces its token
   * and resets its status, keeping linked_at. 409 if another user has it.
   */
  async upsertLinkedItem(input: LinkedItemInput): Promise<LinkedItem> {
    const [row] = await this.db
      .insert(financeItems)
      .values({ ...input, status: 'ok' })
      .onConflictDoUpdate({
        target: financeItems.itemId,
        set: {
          kind: excluded(financeItems.kind),
          institutionId: excluded(financeItems.institutionId),
          institutionName: excluded(financeItems.institutionName),
          products: excluded(financeItems.products),
          encryptedAccessToken: excluded(financeItems.encryptedAccessToken),
          consentExpiresAt: excluded(financeItems.consentExpiresAt),
          status: 'ok',
          errorCode: null,
          updatedAt: new Date(),
        },
        setWhere: eq(financeItems.userId, input.userId),
      })
      .returning({
        itemId: financeItems.itemId,
        kind: financeItems.kind,
        institutionName: financeItems.institutionName,
      });
    if (!row) {
      throw new ItemsError(
        409,
        'ITEM_BELONGS_TO_ANOTHER_USER',
        'That item is linked to another user',
      );
    }
    return row;
  }

  /** The encrypted access token for one of the user's items, for decrypting. */
  async getEncryptedAccessToken(
    userId: string,
    itemId: string,
  ): Promise<string> {
    const [row] = await this.db
      .select({ encryptedAccessToken: financeItems.encryptedAccessToken })
      .from(financeItems)
      .where(ownedItem(userId, itemId));
    if (!row) throw itemNotFound();
    return row.encryptedAccessToken;
  }

  /** Deletes one of the user's items; its accounts and balance history go with it (cascade). */
  async deleteItem(userId: string, itemId: string): Promise<void> {
    const deleted = await this.db
      .delete(financeItems)
      .where(ownedItem(userId, itemId))
      .returning({ itemId: financeItems.itemId });
    if (!deleted.length) throw itemNotFound();
  }

  /** Items to sync, with their encrypted tokens: one user's, or everyone's. */
  listItemsToSync(userId?: string): Promise<ItemToSync[]> {
    return this.db
      .select(itemToSyncColumns)
      .from(financeItems)
      .where(userId ? eq(financeItems.userId, userId) : undefined)
      .orderBy(asc(financeItems.linkedAt));
  }

  /**
   * Any user's item, for a Plaid webhook, which only names the item. Undefined if it isn't here
   * (removed since, or linked by another deployment with the same Plaid keys).
   */
  async findItemToSync(itemId: string): Promise<ItemToSync | undefined> {
    const [row] = await this.db
      .select(itemToSyncColumns)
      .from(financeItems)
      .where(eq(financeItems.itemId, itemId));
    return row;
  }

  /**
   * Saves a sync, all at once:
   * - accounts from accounts.get, replacing the last sync's: accounts Plaid no longer returns are
   *   deleted (their snapshots and transactions stay);
   * - today's (UTC) snapshot of each balance;
   * - transactions, if they were synced, with the cursor to continue from;
   * - and marks the item healthy.
   *
   * `syncedAt` is when the sync started fetching from Plaid. A webhook's sync and a user's
   * Refresh can fetch the same item at once; if one that started later has already been saved, this
   * one is older and is dropped (returns false) rather than putting back older balances and cursor.
   * The item's row stays locked until the save commits, so two saves can't interleave.
   */
  recordSync(
    userId: string,
    itemId: string,
    {
      accounts,
      transactions,
    }: { accounts: SyncedAccount[]; transactions?: TransactionsUpdate },
    syncedAt: Date,
  ): Promise<boolean> {
    const date = syncedAt.toISOString().slice(0, 10);

    return this.db.transaction(async (tx) => {
      const [item] = await tx
        .select({ lastSyncedAt: financeItems.lastSyncedAt })
        .from(financeItems)
        .where(ownedItem(userId, itemId))
        .for('update');
      if (!item) throw itemNotFound();
      if (item.lastSyncedAt && item.lastSyncedAt >= syncedAt) return false;

      await tx
        .update(financeItems)
        .set({
          lastSyncedAt: syncedAt,
          status: 'ok',
          errorCode: null,
          ...(transactions && {
            transactionsCursor: transactions.cursor,
            transactionsSyncedAt: syncedAt,
          }),
        })
        .where(ownedItem(userId, itemId));

      if (transactions) {
        await this.applyTransactions(tx, itemId, transactions);
      }

      const seen = accounts.map((account) => account.accountId);
      await tx
        .delete(financeAccounts)
        .where(
          and(
            eq(financeAccounts.itemId, itemId),
            seen.length
              ? notInArray(financeAccounts.accountId, seen)
              : undefined,
          ),
        );
      if (!accounts.length) return true;

      await tx
        .insert(financeAccounts)
        .values(accounts.map((account) => ({ ...account, itemId, syncedAt })))
        .onConflictDoUpdate({
          target: financeAccounts.accountId,
          set: {
            name: excluded(financeAccounts.name),
            officialName: excluded(financeAccounts.officialName),
            mask: excluded(financeAccounts.mask),
            type: excluded(financeAccounts.type),
            subtype: excluded(financeAccounts.subtype),
            current: excluded(financeAccounts.current),
            available: excluded(financeAccounts.available),
            limit: excluded(financeAccounts.limit),
            isoCurrencyCode: excluded(financeAccounts.isoCurrencyCode),
            unofficialCurrencyCode: excluded(
              financeAccounts.unofficialCurrencyCode,
            ),
            syncedAt: excluded(financeAccounts.syncedAt),
          },
        });

      await tx
        .insert(financeBalanceSnapshots)
        .values(
          accounts.map((account) => ({
            accountId: account.accountId,
            itemId,
            date,
            type: account.type,
            current: account.current,
            available: account.available,
            limit: account.limit,
            isoCurrencyCode: account.isoCurrencyCode,
            unofficialCurrencyCode: account.unofficialCurrencyCode,
            recordedAt: syncedAt,
          })),
        )
        .onConflictDoUpdate({
          target: [
            financeBalanceSnapshots.accountId,
            financeBalanceSnapshots.date,
          ],
          set: {
            type: excluded(financeBalanceSnapshots.type),
            current: excluded(financeBalanceSnapshots.current),
            available: excluded(financeBalanceSnapshots.available),
            limit: excluded(financeBalanceSnapshots.limit),
            isoCurrencyCode: excluded(financeBalanceSnapshots.isoCurrencyCode),
            unofficialCurrencyCode: excluded(
              financeBalanceSnapshots.unofficialCurrencyCode,
            ),
            recordedAt: excluded(financeBalanceSnapshots.recordedAt),
          },
        });
      return true;
    });
  }

  private async applyTransactions(
    tx: Parameters<Parameters<UniverseDb['transaction']>[0]>[0],
    itemId: string,
    { upserted, removed }: TransactionsUpdate,
  ): Promise<void> {
    // A later page can modify what an earlier one added: keep the last of each.
    const latest = [
      ...new Map(
        upserted.map((transaction) => [transaction.transactionId, transaction]),
      ).values(),
    ];
    for (let i = 0; i < latest.length; i += INSERT_BATCH) {
      await tx
        .insert(financeTransactions)
        .values(
          latest
            .slice(i, i + INSERT_BATCH)
            .map((transaction) => ({ ...transaction, itemId })),
        )
        .onConflictDoUpdate({
          target: financeTransactions.transactionId,
          set: {
            accountId: excluded(financeTransactions.accountId),
            amount: excluded(financeTransactions.amount),
            isoCurrencyCode: excluded(financeTransactions.isoCurrencyCode),
            unofficialCurrencyCode: excluded(
              financeTransactions.unofficialCurrencyCode,
            ),
            date: excluded(financeTransactions.date),
            authorizedDate: excluded(financeTransactions.authorizedDate),
            name: excluded(financeTransactions.name),
            merchantName: excluded(financeTransactions.merchantName),
            categoryPrimary: excluded(financeTransactions.categoryPrimary),
            categoryDetailed: excluded(financeTransactions.categoryDetailed),
            paymentChannel: excluded(financeTransactions.paymentChannel),
            pending: excluded(financeTransactions.pending),
            pendingTransactionId: excluded(
              financeTransactions.pendingTransactionId,
            ),
            logoUrl: excluded(financeTransactions.logoUrl),
            updatedAt: new Date(),
          },
        });
    }
    for (let i = 0; i < removed.length; i += INSERT_BATCH) {
      await tx
        .delete(financeTransactions)
        .where(
          and(
            eq(financeTransactions.itemId, itemId),
            inArray(
              financeTransactions.transactionId,
              removed.slice(i, i + INSERT_BATCH),
            ),
          ),
        );
    }
  }

  /** The user's transactions that match the filters, newest first, from after `cursor`. */
  async listTransactions(
    userId: string,
    {
      limit,
      cursor,
      ...filters
    }: { limit: number; cursor?: string } & TransactionFilters,
  ): Promise<TransactionsPage> {
    const after = cursor ? parseTransactionsCursor(cursor) : undefined;
    const t = financeTransactions;
    const rows = await this.db
      .select({
        transaction: t,
        accountName: financeAccounts.name,
        accountMask: financeAccounts.mask,
        institutionName: financeItems.institutionName,
      })
      .from(t)
      .innerJoin(financeItems, eq(t.itemId, financeItems.itemId))
      .leftJoin(financeAccounts, eq(t.accountId, financeAccounts.accountId))
      .where(
        and(
          eq(financeItems.userId, userId),
          matchesFilters(filters),
          after
            ? sql`(${t.date}, ${t.transactionId}) < (${after.date}, ${after.transactionId})`
            : undefined,
        ),
      )
      .orderBy(desc(t.date), desc(t.transactionId))
      .limit(limit + 1);

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      transactions: page.map(
        ({ transaction, accountName, accountMask, institutionName }) => ({
          transactionId: transaction.transactionId,
          itemId: transaction.itemId,
          accountId: transaction.accountId,
          accountName,
          accountMask,
          institutionName,
          amount: transaction.amount,
          isoCurrencyCode: transaction.isoCurrencyCode,
          unofficialCurrencyCode: transaction.unofficialCurrencyCode,
          date: transaction.date,
          name: transaction.name,
          merchantName: transaction.merchantName,
          categoryPrimary: transaction.categoryPrimary,
          categoryDetailed: transaction.categoryDetailed,
          pending: transaction.pending,
          logoUrl: transaction.logoUrl,
        }),
      ),
      nextCursor:
        rows.length > limit && last
          ? formatTransactionsCursor(last.transaction)
          : null,
    };
  }

  /** What the user spent in the transactions that match the filters (see summarizeSpending). */
  async getSpending(
    userId: string,
    {
      groupBy,
      limit,
      ...filters
    }: { groupBy?: SpendingGroup; limit: number } & TransactionFilters,
  ): Promise<Spending> {
    const t = financeTransactions;
    const [transactions, items] = await Promise.all([
      this.db
        .select({
          accountId: t.accountId,
          accountName: financeAccounts.name,
          amount: t.amount,
          currency: sql<
            string | null
          >`coalesce(${t.isoCurrencyCode}, ${t.unofficialCurrencyCode})`,
          date: t.date,
          name: t.name,
          merchantName: t.merchantName,
          categoryPrimary: t.categoryPrimary,
          categoryDetailed: t.categoryDetailed,
        })
        .from(t)
        .innerJoin(financeItems, eq(t.itemId, financeItems.itemId))
        .leftJoin(financeAccounts, eq(t.accountId, financeAccounts.accountId))
        .where(and(eq(financeItems.userId, userId), matchesFilters(filters))),
      this.db
        .select({
          institutionName: financeItems.institutionName,
          status: financeItems.status,
          transactionsSyncedAt: financeItems.transactionsSyncedAt,
          earliestTransaction: min(t.date),
        })
        .from(financeItems)
        .leftJoin(t, eq(t.itemId, financeItems.itemId))
        .where(
          and(
            eq(financeItems.userId, userId),
            arrayContains(financeItems.products, ['transactions']),
          ),
        )
        .groupBy(financeItems.itemId)
        .orderBy(asc(financeItems.linkedAt)),
    ]);
    return {
      ...summarizeSpending(transactions, { groupBy, limit }),
      coverage: items.map((item) => ({
        ...item,
        transactionsSyncedAt: item.transactionsSyncedAt?.toISOString() ?? null,
      })),
    };
  }

  /** Net worth and each item's value per day (see buildHistory). */
  async getHistory(userId: string): Promise<History> {
    const [items, snapshots, accounts] = await Promise.all([
      this.db
        .select({
          itemId: financeItems.itemId,
          institutionName: financeItems.institutionName,
        })
        .from(financeItems)
        .where(eq(financeItems.userId, userId))
        .orderBy(asc(financeItems.linkedAt)),
      this.db
        .select({
          accountId: financeBalanceSnapshots.accountId,
          itemId: financeBalanceSnapshots.itemId,
          date: financeBalanceSnapshots.date,
          type: financeBalanceSnapshots.type,
          current: financeBalanceSnapshots.current,
          isoCurrencyCode: financeBalanceSnapshots.isoCurrencyCode,
          unofficialCurrencyCode:
            financeBalanceSnapshots.unofficialCurrencyCode,
        })
        .from(financeBalanceSnapshots)
        .innerJoin(
          financeItems,
          eq(financeBalanceSnapshots.itemId, financeItems.itemId),
        )
        .where(eq(financeItems.userId, userId)),
      this.db
        .select({ accountId: financeAccounts.accountId })
        .from(financeAccounts)
        .innerJoin(
          financeItems,
          eq(financeAccounts.itemId, financeItems.itemId),
        )
        .where(eq(financeItems.userId, userId)),
    ]);
    return buildHistory({
      items,
      snapshots,
      activeAccountIds: new Set(accounts.map(({ accountId }) => accountId)),
    });
  }

  /**
   * Saves what item.get says about an item after Link update mode, and returns it ready to sync.
   * The access token is unchanged, so it isn't touched.
   */
  async recordUpdate(
    userId: string,
    itemId: string,
    update: {
      institutionId: string | null;
      institutionName: string | null;
      products: string[];
      consentExpiresAt: Date | null;
      status: 'ok' | 'login_required' | 'error';
      errorCode: string | null;
    },
  ): Promise<ItemToSync> {
    const [row] = await this.db
      .update(financeItems)
      .set(update)
      .where(ownedItem(userId, itemId))
      .returning(itemToSyncColumns);
    if (!row) throw itemNotFound();
    return row;
  }

  /**
   * Marks an item broken after a sync fails at Plaid. The next good sync clears it. Like
   * recordSync, it's dropped (returns false) if a sync that started after `startedAt` has already
   * been saved: that one's result is newer than this error.
   */
  recordSyncError(
    userId: string,
    itemId: string,
    status: 'login_required' | 'error',
    errorCode: string,
    startedAt: Date,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [item] = await tx
        .select({ lastSyncedAt: financeItems.lastSyncedAt })
        .from(financeItems)
        .where(ownedItem(userId, itemId))
        .for('update');
      if (!item) throw itemNotFound();
      if (item.lastSyncedAt && item.lastSyncedAt >= startedAt) return false;

      await tx
        .update(financeItems)
        .set({ status, errorCode })
        .where(ownedItem(userId, itemId));
      return true;
    });
  }
}

const ownedItem = (userId: string, itemId: string): SQL | undefined =>
  and(eq(financeItems.itemId, itemId), eq(financeItems.userId, userId));

const matchesFilters = ({
  accountId,
  from,
  to,
  category,
  search,
}: TransactionFilters): SQL | undefined => {
  const t = financeTransactions;
  // so a % or _ in the search is itself, not a wildcard
  const pattern = search && `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  return and(
    accountId ? eq(t.accountId, accountId) : undefined,
    from ? gte(t.date, from) : undefined,
    to ? lte(t.date, to) : undefined,
    category
      ? or(eq(t.categoryPrimary, category), eq(t.categoryDetailed, category))
      : undefined,
    pattern
      ? or(ilike(t.merchantName, pattern), ilike(t.name, pattern))
      : undefined,
  );
};

/** Opaque to the web app: the last row's date and id, which order the list. */
const formatTransactionsCursor = ({
  date,
  transactionId,
}: {
  date: string;
  transactionId: string;
}) => Buffer.from(`${date}|${transactionId}`).toString('base64url');

function parseTransactionsCursor(cursor: string) {
  const [date, transactionId] = Buffer.from(cursor, 'base64url')
    .toString()
    .split('|');
  if (!date || !transactionId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new ItemsError(400, 'INVALID_CURSOR', 'Invalid cursor');
  }
  return { date, transactionId };
}

/** Everything the web app sees: no token or sync cursor. */
const toSummary = (item: ItemRow): ItemSummary => ({
  itemId: item.itemId,
  kind: item.kind,
  institutionId: item.institutionId,
  institutionName: item.institutionName,
  status: item.status,
  errorCode: item.errorCode,
  consentExpirationTime: item.consentExpiresAt?.getTime() ?? null,
  linkedAt: item.linkedAt.getTime(),
  lastSyncedAt: item.lastSyncedAt?.getTime() ?? null,
});
