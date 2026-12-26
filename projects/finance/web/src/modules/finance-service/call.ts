import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { ORPCError } from '@orpc/client';

import type {
  History,
  Overview,
  TransactionsPage,
  TransactionsQuery,
} from '@projects/finance-contracts';

import {
  financeServiceClient,
  type FinanceServiceClient,
} from './finance-service-client';

/**
 * What a call to finance-service gives back. Errors are returned rather than thrown, because Next
 * hides a thrown error's message in production.
 */
export type ActionResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; message: string };

/** Calls finance-service as the signed-in user, from a server action or server component. */
export async function withFinanceService<T extends object>(
  call: (client: FinanceServiceClient) => Promise<T>,
): Promise<ActionResult<T>> {
  const token = await convexAuthNextjsToken();
  if (!token) return { ok: false, message: 'Signed out. Sign in again.' };
  try {
    return { ok: true, ...(await call(financeServiceClient(token))) };
  } catch (error) {
    if (error instanceof ORPCError) {
      return { ok: false, message: messageFor(error) };
    }
    // Only the message: the error can carry the request's headers, tokens included.
    // eslint-disable-next-line no-console
    console.error(
      "Couldn't reach finance-service:",
      error instanceof Error ? error.message : error,
    );
    return { ok: false, message: "Couldn't reach finance-service" };
  }
}

/** The user's items and accounts, for server components to render. */
export function loadOverview(): Promise<ActionResult<{ overview: Overview }>> {
  return withFinanceService(async (client) => ({
    overview: await client.getOverview(),
  }));
}

/** Net worth and each item's value per day. */
export function loadHistory(): Promise<ActionResult<{ history: History }>> {
  return withFinanceService(async (client) => ({
    history: await client.getHistory(),
  }));
}

/** A page of transactions, newest first. */
export function loadTransactions(
  query: TransactionsQuery,
): Promise<ActionResult<{ page: TransactionsPage }>> {
  return withFinanceService(async (client) => ({
    page: await client.getTransactions({ query }),
  }));
}

function messageFor({ status, message }: ORPCError<string, unknown>): string {
  if (status === 401) return 'Your session expired. Sign in again.';
  if (status === 403) return "This account doesn't have access to Finance.";
  return message;
}
