import { Injectable, Logger } from '@nestjs/common';

import type { Id } from '@platform/convex-contracts';
import type {
  ItemSyncResult,
  LinkedItem,
  LinkKind,
} from '@projects/finance-contracts';

import { EnvironmentService } from '../../config/environment';
import { TokenCipherService } from '../crypto/token-cipher.service';
import { LINK_PRODUCTS } from '../plaid/link-products';
import {
  formatPlaidError,
  Plaid,
  PlaidService,
  plaidErrorCode,
} from '../plaid/plaid.service';
import { FinanceStoreService } from '../store/finance-store.service';
import { statusForError, SyncService } from '../sync/sync.service';

/** What every link token is created with. */
const LINK_TOKEN_BASE = {
  client_name: 'Finance',
  language: 'en',
  country_codes: [Plaid.CountryCode.Us],
} satisfies Partial<Plaid.LinkTokenCreateRequest>;

/** Plaid error codes from item.remove that mean the item is already gone at Plaid. */
const ALREADY_REMOVED = new Set(['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN']);

/** Linking and unlinking Plaid items. See projects/finance/LINK.md. */
@Injectable()
export class ItemsService {
  private readonly logger = new Logger(ItemsService.name);
  private readonly webhookUrl: string | undefined;

  constructor(
    environmentService: EnvironmentService,
    private readonly plaidService: PlaidService,
    private readonly store: FinanceStoreService,
    private readonly tokenCipher: TokenCipherService,
    private readonly syncService: SyncService,
  ) {
    this.webhookUrl = environmentService.environment.plaidWebhookUrl;
  }

  private get plaid() {
    return this.plaidService.client;
  }

  async createLinkToken(
    userId: Id<'users'>,
    kind: LinkKind,
  ): Promise<{ linkToken: string; expiration: string }> {
    const { link_token, expiration } = await this.plaid.link.createToken({
      ...LINK_TOKEN_BASE,
      user: { client_user_id: userId },
      ...LINK_PRODUCTS[kind],
      // So Plaid says when the item has new data, rather than us polling (see PlaidWebhooksService)
      ...(this.webhookUrl && { webhook: this.webhookUrl }),
      // pull as much history as Plaid allows on the first sync
      ...(kind === 'bank' && { transactions: { days_requested: 730 } }),
    });
    return { linkToken: link_token, expiration };
  }

  async exchangePublicToken(
    userId: Id<'users'>,
    publicToken: string,
    kind: LinkKind,
  ): Promise<LinkedItem> {
    const { access_token, item_id } = await this.plaid.item.exchangePublicToken(
      { public_token: publicToken },
    );

    const encryptedAccessToken = this.tokenCipher.encrypt(
      access_token,
      userId,
      item_id,
    );
    let saved;
    let products: string[];
    try {
      const { item } = await this.plaid.item.get({ access_token });
      products = item.products;
      saved = await this.store.upsertLinkedItem({
        userId,
        itemId: item_id,
        kind,
        institutionId: item.institution_id ?? null,
        institutionName: item.institution_name ?? null,
        products: item.products,
        encryptedAccessToken,
        consentExpiresAt: item.consent_expiration_time
          ? new Date(item.consent_expiration_time)
          : null,
      });
      this.logger.log(
        `Linked ${saved.institutionName ?? item.institution_id} (${kind}, item ${item_id}), products: ${item.products.join(', ')}`,
      );
    } catch (error) {
      // Nothing saved the token, so nothing could ever remove this item. Remove it now so Plaid
      // doesn't bill for it.
      await this.plaid.item.remove({ access_token }).catch((removeError) => {
        this.logger.error(
          `Couldn't remove unsaved item ${item_id}: ${formatPlaidError(removeError)}`,
        );
      });
      throw error;
    }

    // So the home page has balances right away. The item is saved either way; a failed sync
    // shows on it and the next one retries.
    await this.syncService.syncItem({
      userId,
      itemId: saved.itemId,
      institutionName: saved.institutionName,
      encryptedAccessToken,
      products,
      // From the start even if the item was linked before: saving transactions again is harmless.
      transactionsCursor: null,
    });
    return saved;
  }

  /**
   * A link token for Link's update mode on one of the user's items. With no `products`, Link fixes
   * whatever is wrong with the login (or renews OAuth consent) and keeps the same access token.
   * `accountSelection` also lets the user pick which accounts the item shares, e.g. to add a new
   * 401(k) at an institution that's already linked.
   */
  async createUpdateLinkToken(
    userId: Id<'users'>,
    itemId: string,
    accountSelection: boolean,
  ): Promise<{ linkToken: string; expiration: string }> {
    const accessToken = await this.accessToken(userId, itemId);
    const { link_token, expiration } = await this.plaid.link.createToken({
      ...LINK_TOKEN_BASE,
      user: { client_user_id: userId },
      access_token: accessToken,
      ...(accountSelection && { update: { account_selection_enabled: true } }),
    });
    return { linkToken: link_token, expiration };
  }

  /**
   * Saves the item as Plaid now has it (its error, if it has one, and its consent expiry), then
   * syncs it, which picks up any accounts the user added and records any error that's left. Runs
   * after Link's update mode succeeds, and when an ITEM webhook says the item changed.
   */
  async reloadItem(userId: string, itemId: string): Promise<ItemSyncResult> {
    const accessToken = await this.accessToken(userId, itemId);
    const { item } = await this.plaid.item.get({ access_token: accessToken });
    const errorCode = item.error?.error_code ?? null;
    const updated = await this.store.recordUpdate(userId, itemId, {
      institutionId: item.institution_id ?? null,
      institutionName: item.institution_name ?? null,
      products: item.products,
      consentExpiresAt: item.consent_expiration_time
        ? new Date(item.consent_expiration_time)
        : null,
      status: errorCode ? statusForError(errorCode) : 'ok',
      errorCode,
    });
    this.logger.log(
      `Updated ${updated.institutionName ?? item.institution_id} (item ${itemId})${errorCode ? `, still ${errorCode}` : ''}`,
    );
    return this.syncService.syncItem(updated);
  }

  /** Removes the item at Plaid, which stops billing for it, then deletes it and its data. */
  async removeItem(userId: Id<'users'>, itemId: string): Promise<void> {
    const accessToken = await this.accessToken(userId, itemId);

    try {
      await this.plaid.item.remove({ access_token: accessToken });
    } catch (error) {
      const code = plaidErrorCode(error);
      if (!code || !ALREADY_REMOVED.has(code)) throw error;
      this.logger.warn(`Item ${itemId} was already gone at Plaid (${code})`);
    }

    await this.store.deleteItem(userId, itemId);
    this.logger.log(`Removed item ${itemId}`);
  }

  /** One of the user's items' access tokens, decrypted. 404 if the item isn't theirs. */
  private async accessToken(userId: string, itemId: string) {
    const encryptedAccessToken = await this.store.getEncryptedAccessToken(
      userId,
      itemId,
    );
    return this.tokenCipher.decrypt(encryptedAccessToken, userId, itemId);
  }
}
