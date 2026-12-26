'use server';

import { refresh } from 'next/cache';
import { z } from 'zod';

import {
  type ItemSyncResult,
  linkKindSchema,
} from '@projects/finance-contracts';

import { type ActionResult, withFinanceService } from '../finance-service/call';

// Server actions that forward to finance-service as the signed-in user. The ones that change data
// refresh the page on success, so its server components load it again.

export async function createLinkToken(
  kind: unknown,
): Promise<ActionResult<{ linkToken: string }>> {
  const parsedKind = linkKindSchema.safeParse(kind);
  if (!parsedKind.success)
    return { ok: false, message: 'Unknown account type' };

  return await withFinanceService(async (client) => {
    const { linkToken } = await client.createLinkToken({
      body: { kind: parsedKind.data },
    });
    return { linkToken };
  });
}

const exchangeSchema = z.object({
  publicToken: z.string().min(1),
  kind: linkKindSchema,
});

export async function exchangePublicToken(
  input: unknown,
): Promise<ActionResult<{ institutionName: string | null }>> {
  const parsed = exchangeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'Invalid request' };

  return await withFinanceService(async (client) => {
    const { institutionName } = await client.exchangePublicToken({
      body: parsed.data,
    });
    refresh();
    return { institutionName };
  });
}

const updateTokenSchema = z.object({
  itemId: z.string().min(1),
  accountSelection: z.boolean(),
});

/** A link token for Link's update mode on one item: reconnect it, or choose its accounts. */
export async function createUpdateLinkToken(
  input: unknown,
): Promise<ActionResult<{ linkToken: string }>> {
  const parsed = updateTokenSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'Invalid request' };

  return await withFinanceService(async (client) => {
    const { linkToken } = await client.createUpdateLinkToken({
      params: { itemId: parsed.data.itemId },
      body: { accountSelection: parsed.data.accountSelection },
    });
    return { linkToken };
  });
}

/** After Link's update mode succeeds: reloads the item from Plaid and syncs it. */
export async function completeUpdate(
  itemId: unknown,
): Promise<ActionResult<{ sync: ItemSyncResult }>> {
  const parsed = z.string().min(1).safeParse(itemId);
  if (!parsed.success) return { ok: false, message: 'Invalid item' };

  return await withFinanceService(async (client) => {
    const sync = await client.completeUpdate({
      params: { itemId: parsed.data },
    });
    refresh();
    return { sync };
  });
}

export async function removeItem(itemId: unknown): Promise<ActionResult> {
  const parsed = z.string().min(1).safeParse(itemId);
  if (!parsed.success) return { ok: false, message: 'Invalid item' };

  return await withFinanceService(async (client) => {
    await client.removeItem({ params: { itemId: parsed.data } });
    refresh();
    return {};
  });
}

/** Refreshes the user's balances from Plaid, then the page. */
export async function syncAccounts(): Promise<
  ActionResult<{ items: ItemSyncResult[] }>
> {
  return await withFinanceService(async (client) => {
    const { items } = await client.syncItems();
    refresh();
    return { items };
  });
}
