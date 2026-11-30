import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, notInArray, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  financeAccounts,
  financeBalanceSnapshots,
  financeItems,
} from '@platform/postgres-db';
import type {
  ItemSummary,
  LinkedItem,
  LinkKind,
  Overview,
} from '@projects/finance-contracts';

import { ItemsError } from '../items/items.errors';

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
  'userId' | 'itemId' | 'institutionName' | 'encryptedAccessToken'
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

/** The value an `ON CONFLICT DO UPDATE` would have inserted into `column`. */
const excluded = (column: PgColumn) => sql.raw(`excluded."${column.name}"`);

const itemNotFound = () =>
  new ItemsError(404, 'ITEM_NOT_FOUND', 'No such item');

/**
 * finance's tables in Postgres (platform/postgres/db/src/schemas/finance.ts). Every method is scoped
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
        .innerJoin(financeItems, eq(financeAccounts.itemId, financeItems.itemId))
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
      .select({
        userId: financeItems.userId,
        itemId: financeItems.itemId,
        institutionName: financeItems.institutionName,
        encryptedAccessToken: financeItems.encryptedAccessToken,
      })
      .from(financeItems)
      .where(userId ? eq(financeItems.userId, userId) : undefined)
      .orderBy(asc(financeItems.linkedAt));
  }

  /**
   * Saves an item's accounts from accounts.get, replacing the last sync's: accounts Plaid no longer
   * returns are deleted (their snapshots stay). Also records today's (UTC) snapshot of each balance
   * and marks the item healthy.
   */
  async recordAccounts(
    userId: string,
    itemId: string,
    accounts: SyncedAccount[],
    syncedAt: Date,
  ): Promise<void> {
    const date = syncedAt.toISOString().slice(0, 10);

    await this.db.transaction(async (tx) => {
      const [item] = await tx
        .update(financeItems)
        .set({ lastSyncedAt: syncedAt, status: 'ok', errorCode: null })
        .where(ownedItem(userId, itemId))
        .returning({ itemId: financeItems.itemId });
      if (!item) throw itemNotFound();

      const seen = accounts.map((account) => account.accountId);
      await tx
        .delete(financeAccounts)
        .where(
          and(
            eq(financeAccounts.itemId, itemId),
            seen.length ? notInArray(financeAccounts.accountId, seen) : undefined,
          ),
        );
      if (!accounts.length) return;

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
    });
  }

  /** Marks an item broken after a sync fails at Plaid. The next good sync clears it. */
  async recordSyncError(
    userId: string,
    itemId: string,
    status: 'login_required' | 'error',
    errorCode: string,
  ): Promise<void> {
    const updated = await this.db
      .update(financeItems)
      .set({ status, errorCode })
      .where(ownedItem(userId, itemId))
      .returning({ itemId: financeItems.itemId });
    if (!updated.length) throw itemNotFound();
  }
}

const ownedItem = (userId: string, itemId: string) =>
  and(eq(financeItems.itemId, itemId), eq(financeItems.userId, userId));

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
