import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PlaidError } from 'plaid';

import type { PlaidWebhook } from '@projects/finance-contracts';

import { EnvironmentService } from '../../config/environment';
import { TokenCipherService } from '../crypto/token-cipher.service';
import { ItemsService } from '../items/items.service';
import {
  formatPlaidError,
  isTransientPlaidError,
  PlaidService,
} from '../plaid/plaid.service';
import {
  FinanceStoreService,
  type ItemToSync,
} from '../store/finance-store.service';
import { SyncService } from '../sync/sync.service';

import {
  type PlaidWebhookKey,
  verifyPlaidWebhook,
  WebhookVerificationError,
} from './plaid-webhook-verification';

/** The item has new data: sync it (accounts.get, and transactions.sync for bank items). */
const SYNC_WEBHOOKS = new Set([
  // Plaid refreshed the item's transactions, and its balances with them.
  'TRANSACTIONS:SYNC_UPDATES_AVAILABLE',
  // Plaid refreshed an investments item's holdings, and its balances with them.
  'HOLDINGS:DEFAULT_UPDATE',
]);

/** The item itself changed: reload its status and consent expiry from Plaid, then sync it. */
const RELOAD_WEBHOOKS = new Set([
  'ITEM:ERROR',
  'ITEM:LOGIN_REPAIRED',
  'ITEM:PENDING_DISCONNECT',
  'ITEM:PENDING_EXPIRATION',
  'ITEM:USER_PERMISSION_REVOKED',
  'ITEM:USER_ACCOUNT_REVOKED',
]);

/** How long a verification key is trusted before it's fetched again, in case Plaid expired it. */
const KEY_CACHE_MS = 24 * 60 * 60 * 1000;

/** Waits between tries at setting items' webhooks while Plaid can't be reached; the last repeats. */
const WEBHOOK_UPDATE_RETRY_MS = [1, 5, 15, 60].map(
  (minutes) => minutes * 60_000,
);
const retryDelay = (attempt: number) =>
  WEBHOOK_UPDATE_RETRY_MS[attempt] ?? 60 * 60_000;

/**
 * Refreshes items when Plaid says they changed, instead of polling. Every item is linked with
 * PLAID_WEBHOOK_URL (see ItemsService), and at startup any item with a different webhook (linked
 * before it was set, or since it changed) is moved to it.
 *
 * Nothing polls, so an item whose webhook was missed waits for its next webhook or a Refresh.
 * transactions.sync then picks up everything since the item's cursor, and the balance history
 * carries the last balance over the gap.
 */
@Injectable()
export class PlaidWebhooksService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(PlaidWebhooksService.name);
  private readonly webhookUrl: string | undefined;
  private readonly keys = new Map<
    string,
    { key: Promise<PlaidWebhookKey>; fetchedAt: number }
  >();
  private retryTimer: NodeJS.Timeout | undefined;

  constructor(
    environmentService: EnvironmentService,
    private readonly plaidService: PlaidService,
    private readonly store: FinanceStoreService,
    private readonly tokenCipher: TokenCipherService,
    private readonly itemsService: ItemsService,
    private readonly syncService: SyncService,
  ) {
    this.webhookUrl = environmentService.environment.plaidWebhookUrl;
  }

  private get plaid() {
    return this.plaidService.client;
  }

  public onApplicationBootstrap(): void {
    if (!this.webhookUrl) {
      this.logger.warn(
        "PLAID_WEBHOOK_URL isn't set: items get no webhooks, so they only refresh on Refresh",
      );
      return;
    }
    // In the background: Plaid being slow or down shouldn't hold up startup.
    void this.updateWebhookUrls(this.webhookUrl);
  }

  public onApplicationShutdown(): void {
    clearTimeout(this.retryTimer);
  }

  /** @throws WebhookVerificationError if it isn't a webhook from Plaid. */
  public verify(token: string | undefined, body: Buffer): Promise<void> {
    return verifyPlaidWebhook({
      token,
      body,
      getKey: (keyId) => this.getKey(keyId),
    });
  }

  /** Never throws: failures are logged, and the item's next webhook tries again. */
  public async handle({
    webhook_type,
    webhook_code,
    item_id,
  }: PlaidWebhook): Promise<void> {
    const name = `${webhook_type}:${webhook_code}`;
    const sync = SYNC_WEBHOOKS.has(name);
    const reload = RELOAD_WEBHOOKS.has(name);
    if (!item_id || (!sync && !reload)) {
      this.logger.debug(`Ignoring Plaid webhook ${name}`);
      return;
    }

    try {
      const item = await this.store.findItemToSync(item_id);
      if (!item) {
        this.logger.warn(`Plaid webhook ${name} for unknown item ${item_id}`);
        return;
      }
      this.logger.log(`Plaid webhook ${name} for item ${item_id}`);
      if (reload) {
        await this.itemsService.reloadItem(item.userId, item.itemId);
      } else {
        await this.syncService.syncItem(item);
      }
    } catch (error) {
      this.logger.error(
        `Couldn't handle Plaid webhook ${name} for item ${item_id}: ${formatPlaidError(error)}`,
      );
    }
  }

  /** Cached, since every webhook needs one and Plaid rarely rotates them. */
  private getKey(keyId: string): Promise<PlaidWebhookKey> {
    const cached = this.keys.get(keyId);
    if (cached && Date.now() - cached.fetchedAt < KEY_CACHE_MS) {
      return cached.key;
    }
    const key = this.plaid.webhook.getVerificationKey({ key_id: keyId }).then(
      ({ key }) => key,
      (error: unknown) => {
        // Plaid has no such key, so Plaid didn't sign this: a 401. Anything else (Plaid
        // unreachable) stays a 500, so Plaid retries the webhook.
        if (
          error instanceof PlaidError &&
          (error.statusCode === 400 || error.statusCode === 404)
        ) {
          throw new WebhookVerificationError(`Unknown key ${keyId}`);
        }
        throw error;
      },
    );
    // Don't cache a failure: an unknown key stays unknown, and anything else is fetched again on
    // Plaid's retry.
    key.catch(() => this.keys.delete(keyId));
    this.keys.set(keyId, { key, fetchedAt: Date.now() });
    return key;
  }

  /**
   * Points every item (or only `itemIds`) at `webhookUrl`; item.get and item.webhook.update are
   * both free. With nothing polling, an item left without the webhook would never refresh on its
   * own, so items that failed because Plaid or the database couldn't be reached are tried again
   * with backoff. Any other failure (the item is gone at Plaid, say) is logged and left.
   */
  private async updateWebhookUrls(
    webhookUrl: string,
    itemIds?: Set<string>,
    attempt = 0,
  ): Promise<void> {
    let items: ItemToSync[];
    try {
      items = await this.store.listItemsToSync();
    } catch (error) {
      this.logger.error(
        `Couldn't list items to set their webhooks: ${formatPlaidError(error)}`,
      );
      this.retryWebhookUrls(webhookUrl, itemIds, attempt);
      return;
    }

    let updated = 0;
    const failed = new Set<string>();
    for (const item of items) {
      if (itemIds && !itemIds.has(item.itemId)) continue;
      try {
        const accessToken = this.tokenCipher.decrypt(
          item.encryptedAccessToken,
          item.userId,
          item.itemId,
        );
        const { item: plaidItem } = await this.plaid.item.get({
          access_token: accessToken,
        });
        if (plaidItem.webhook === webhookUrl) continue;
        await this.plaid.item.updateWebhook({
          access_token: accessToken,
          webhook: webhookUrl,
        });
        updated++;
      } catch (error) {
        const transient = isTransientPlaidError(error);
        if (transient) failed.add(item.itemId);
        this.logger.warn(
          `Couldn't set item ${item.itemId}'s webhook${transient ? '' : ' (not retrying)'}: ${formatPlaidError(error)}`,
        );
      }
    }
    if (updated > 0) {
      this.logger.log(`Pointed ${updated} items' webhooks at ${webhookUrl}`);
    }
    if (failed.size > 0) this.retryWebhookUrls(webhookUrl, failed, attempt);
  }

  private retryWebhookUrls(
    webhookUrl: string,
    itemIds: Set<string> | undefined,
    attempt: number,
  ): void {
    const delay = retryDelay(attempt);
    this.logger.warn(
      `Trying ${itemIds ? `${itemIds.size} items' webhooks` : 'the webhooks'} again in ${delay / 60_000} min`,
    );
    this.retryTimer = setTimeout(
      () => void this.updateWebhookUrls(webhookUrl, itemIds, attempt + 1),
      delay,
    );
    // Don't keep the process alive if the app exits without shutdown hooks.
    this.retryTimer.unref();
  }
}
