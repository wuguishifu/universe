import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { z } from 'zod';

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
  call: (client: FinanceServiceClient) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  const token = await convexAuthNextjsToken();
  if (!token) return { ok: false, message: 'Signed out. Sign in again.' };
  try {
    return await call(financeServiceClient(token));
  } catch (error) {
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
  return withFinanceService(async (client) => {
    const response = await client.getOverview();
    return response.status === 200
      ? { ok: true, overview: response.body }
      : failure(response);
  });
}

/** Net worth and each item's value per day. */
export function loadHistory(): Promise<ActionResult<{ history: History }>> {
  return withFinanceService(async (client) => {
    const response = await client.getHistory();
    return response.status === 200
      ? { ok: true, history: response.body }
      : failure(response);
  });
}

/** A page of transactions, newest first. */
export function loadTransactions(
  query: TransactionsQuery,
): Promise<ActionResult<{ page: TransactionsPage }>> {
  return withFinanceService(async (client) => {
    const response = await client.getTransactions({ query });
    return response.status === 200
      ? { ok: true, page: response.body }
      : failure(response);
  });
}

const errorBodySchema = z.object({ message: z.string() });

export function failure(response: { status: number; body: unknown }): {
  ok: false;
  message: string;
} {
  if (response.status === 401) {
    return { ok: false, message: 'Your session expired. Sign in again.' };
  }
  if (response.status === 403) {
    return {
      ok: false,
      message: "This account doesn't have access to Finance.",
    };
  }
  const body = errorBodySchema.safeParse(response.body);
  return {
    ok: false,
    message: body.success
      ? body.data.message
      : `finance-service returned ${response.status}`,
  };
}
