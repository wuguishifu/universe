import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import type { ItemSyncResult } from '@projects/finance-contracts';

import { TokenCipherService } from '../crypto/token-cipher.service';
import {
  formatPlaidError,
  type Plaid,
  PlaidService,
  plaidErrorCode,
} from '../plaid/plaid.service';
import {
  FinanceStoreService,
  type ItemToSync,
  type SyncedTransaction,
  type TransactionsUpdate,
} from '../store/finance-store.service';

/** Plaid errors that need the user to log in again through Link (update mode). */
const LOGIN_REQUIRED = new Set(['ITEM_LOGIN_REQUIRED', 'PENDING_DISCONNECT']);

/** The status to record for an item Plaid reported `errorCode` on. */
export const statusForError = (errorCode: string) =>
  LOGIN_REQUIRED.has(errorCode) ? 'login_required' : 'error';

/**
 * Copies accounts and balances from Plaid into Postgres. Uses accounts.get, which returns the
 * balances Plaid last fetched (it refreshes them itself, a few times a day) and is free; the
 * real-time accounts.getBalance is billed per call.
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);
  private syncingAll = false;

  constructor(
    private readonly plaidService: PlaidService,
    private readonly store: FinanceStoreService,
    private readonly tokenCipher: TokenCipherService,
  ) {}

  /** Every user's items, so balance history builds up without anyone opening the app. */
  @Cron(CronExpression.EVERY_6_HOURS)
  async syncAll(): Promise<void> {
    if (this.syncingAll) return;
    this.syncingAll = true;
    try {
      const items = await this.store.listItemsToSync();
      const results = await this.syncItems(items);
      const failed = results.filter((result) => !result.ok).length;
      this.logger.log(
        `Synced ${results.length - failed}/${results.length} items${failed ? ` (${failed} failed)` : ''}`,
      );
    } catch (error) {
      this.logger.error(`Scheduled sync failed: ${formatPlaidError(error)}`);
    } finally {
      this.syncingAll = false;
    }
  }

  async syncUser(userId: string): Promise<ItemSyncResult[]> {
    const items = await this.store.listItemsToSync(userId);
    return this.syncItems(items);
  }

  /** One at a time: there are only a few, and it keeps Plaid's rate limits out of the picture. */
  async syncItems(items: ItemToSync[]): Promise<ItemSyncResult[]> {
    const results: ItemSyncResult[] = [];
    for (const item of items) {
      results.push(await this.syncItem(item));
    }
    return results;
  }

  /** Never throws: failures are logged, recorded on the item when Plaid says why, and returned. */
  async syncItem(item: ItemToSync): Promise<ItemSyncResult> {
    const { userId, itemId, institutionName } = item;
    const result = { itemId, institutionName };
    // Before fetching: recordSync drops this sync if one that started later was saved first.
    const startedAt = new Date();

    let accounts;
    let transactions: TransactionsUpdate | undefined;
    try {
      const accessToken = this.tokenCipher.decrypt(
        item.encryptedAccessToken,
        userId,
        itemId,
      );
      ({ accounts } = await this.plaidService.client.accounts.get({
        access_token: accessToken,
      }));
      // Only for items with the product: calling it on another would add it, and bill for it.
      if (item.products.includes('transactions')) {
        transactions = await this.fetchTransactions(
          accessToken,
          item.transactionsCursor,
        ).catch((error: unknown) => {
          // A broken login fails the whole sync. Anything else only costs this round of
          // transactions; the cursor stays put, so the next sync picks them up.
          if (LOGIN_REQUIRED.has(plaidErrorCode(error) ?? '')) throw error;
          this.logger.warn(
            `Couldn't sync item ${itemId}'s transactions: ${formatPlaidError(error)}`,
          );
          return undefined;
        });
      }
    } catch (error) {
      this.logger.warn(
        `Couldn't sync item ${itemId}: ${formatPlaidError(error)}`,
      );
      const errorCode = plaidErrorCode(error);
      if (!errorCode) return { ...result, ok: false, errorCode: 'SYNC_FAILED' };
      await this.store
        .recordSyncError(
          userId,
          itemId,
          statusForError(errorCode),
          errorCode,
          startedAt,
        )
        .catch((recordError) =>
          this.logger.error(
            `Couldn't record the error on item ${itemId}: ${formatPlaidError(recordError)}`,
          ),
        );
      return { ...result, ok: false, errorCode };
    }

    try {
      await this.store.recordSync(
        userId,
        itemId,
        {
          transactions,
          accounts: accounts.map((account) => ({
            accountId: account.account_id,
            name: account.name,
            officialName: account.official_name ?? null,
            mask: account.mask ?? null,
            type: account.type,
            subtype: account.subtype ?? null,
            current: account.balances.current ?? null,
            available: account.balances.available ?? null,
            limit: account.balances.limit ?? null,
            isoCurrencyCode: account.balances.iso_currency_code ?? null,
            unofficialCurrencyCode:
              account.balances.unofficial_currency_code ?? null,
          })),
        },
        startedAt,
      );
      return { ...result, ok: true };
    } catch (error) {
      this.logger.error(
        `Couldn't save item ${itemId}'s sync: ${formatPlaidError(error)}`,
      );
      return { ...result, ok: false, errorCode: 'SYNC_FAILED' };
    }
  }

  /**
   * Every page of transactions.sync since `cursor` (from the start, on the first sync: up to the
   * 730 days requested at link time). Plaid asks for a restart from the same cursor when the data
   * changes mid-way through the pages. Undefined while Plaid hasn't pulled the item's transactions
   * yet (just after linking), so the cursor isn't moved past them.
   */
  private async fetchTransactions(
    accessToken: string,
    cursor: string | null,
  ): Promise<TransactionsUpdate | undefined> {
    for (let attempt = 1; ; attempt++) {
      const update: TransactionsUpdate = {
        upserted: [],
        removed: [],
        cursor: cursor ?? '',
      };
      try {
        let hasMore = true;
        while (hasMore) {
          const page = await this.plaidService.client.transactions.sync({
            access_token: accessToken,
            ...(update.cursor && { cursor: update.cursor }),
            count: 500,
          });
          if (page.transactions_update_status === 'NOT_READY') return undefined;
          update.upserted.push(
            ...[...page.added, ...page.modified].map(toSyncedTransaction),
          );
          update.removed.push(
            ...page.removed.map(({ transaction_id }) => transaction_id),
          );
          update.cursor = page.next_cursor;
          hasMore = page.has_more;
        }
        return update;
      } catch (error) {
        if (
          attempt < MAX_SYNC_ATTEMPTS &&
          plaidErrorCode(error) ===
            'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'
        ) {
          continue;
        }
        throw error;
      }
    }
  }
}

/** How many times to restart transactions.sync's pages when Plaid's data changes under them. */
const MAX_SYNC_ATTEMPTS = 3;

const toSyncedTransaction = (
  transaction: Plaid.Transaction,
): SyncedTransaction => ({
  transactionId: transaction.transaction_id,
  accountId: transaction.account_id,
  amount: transaction.amount,
  isoCurrencyCode: transaction.iso_currency_code,
  unofficialCurrencyCode: transaction.unofficial_currency_code,
  date: transaction.date,
  authorizedDate: transaction.authorized_date,
  name: transaction.name,
  merchantName: transaction.merchant_name ?? null,
  categoryPrimary: transaction.personal_finance_category?.primary ?? null,
  categoryDetailed: transaction.personal_finance_category?.detailed ?? null,
  paymentChannel: transaction.payment_channel,
  pending: transaction.pending,
  pendingTransactionId: transaction.pending_transaction_id,
  logoUrl: transaction.logo_url ?? null,
});
