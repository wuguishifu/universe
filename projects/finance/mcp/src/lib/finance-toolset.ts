import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { z } from 'zod';

import { type McpToolset, procedureResult } from '@platform/mcp-toolkit';
import {
  ACTING_USER_HEADER,
  financeRootRouter,
  spendingGroupSchema,
  type TransactionsPage,
} from '@projects/finance-contracts';

export type FinanceToolsetOptions = {
  /** finance-service's origin. The contract adds `/api`. */
  baseUrl: string;
  /** finance-service's API_TOKEN, which can read any user's data. */
  apiToken: string;
  /**
   * Whose finances each caller sees: Convex `users` ids by the caller's `subject`. Callers who
   * aren't in it don't get the tools.
   */
  users: ReadonlyMap<string, string>;
};

const CATEGORIES =
  "Categories are Plaid's. The primary ones for spending are FOOD_AND_DRINK (groceries, " +
  'restaurants, coffee), GENERAL_MERCHANDISE, RENT_AND_UTILITIES, TRANSPORTATION, TRAVEL, ' +
  'ENTERTAINMENT, MEDICAL, PERSONAL_CARE, HOME_IMPROVEMENT, GENERAL_SERVICES (insurance, ' +
  'education, childcare), GOVERNMENT_AND_NON_PROFIT (taxes, donations), BANK_FEES, LOAN_PAYMENTS ' +
  'and OTHER. Each has detailed ones that start with it, e.g. FOOD_AND_DRINK_GROCERIES, ' +
  'FOOD_AND_DRINK_RESTAURANT and FOOD_AND_DRINK_COFFEE.';

const filters = {
  from: z.iso
    .date()
    .optional()
    .describe('First day, YYYY-MM-DD. Leave out to start at the oldest data.'),
  to: z.iso
    .date()
    .optional()
    .describe('Last day (inclusive), YYYY-MM-DD. Leave out for up to today.'),
  category: z
    .string()
    .min(1)
    .optional()
    .describe('One primary or detailed category, exactly as Plaid spells it.'),
  search: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Part of the merchant or transaction name, in any case.'),
  accountId: z
    .string()
    .min(1)
    .optional()
    .describe('An `accountId` from finance_get_accounts.'),
};

/** What a model needs of each transaction. A page of them is long enough without the rest. */
const toModelPage = ({ transactions, nextCursor }: TransactionsPage) => ({
  transactions: transactions.map((transaction) => ({
    date: transaction.date,
    amount: transaction.amount,
    currency: transaction.isoCurrencyCode ?? transaction.unofficialCurrencyCode,
    merchant: transaction.merchantName,
    name: transaction.name,
    category: transaction.categoryDetailed ?? transaction.categoryPrimary,
    account: transaction.accountName,
    institution: transaction.institutionName,
    pending: transaction.pending,
  })),
  nextCursor,
});

/** A user's accounts, transactions and spending, through finance-service's API. Only reads. */
export function createFinanceToolset({
  baseUrl,
  apiToken,
  users,
}: FinanceToolsetOptions): McpToolset {
  return {
    name: 'finance',
    register: (server, { subject }) => {
      const userId = users.get(subject);
      if (!userId) return;

      const api: JsonifiedClient<
        ContractRouterClient<typeof financeRootRouter>
      > = createORPCClient(
        new OpenAPILink(financeRootRouter, {
          url: baseUrl,
          headers: {
            authorization: `Bearer ${apiToken}`,
            [ACTING_USER_HEADER]: userId,
          },
        }),
      );

      server.registerTool(
        'finance_get_spending',
        {
          title: 'Get spending',
          description:
            "How much the user spent, from their linked banks' and cards' transactions: in total " +
            '(`totals`) and, with `groupBy`, split up (`groups`). Use this for any "how much did I ' +
            'spend" question rather than adding up finance_list_transactions.\n' +
            '- Spending is money out less refunds, pending transactions included. `amount` is ' +
            'positive for money spent. Currencies are never added together.\n' +
            '- Transfers between accounts, credit card payments (the purchases on the card are ' +
            'counted instead) and income are left out. `notCounted` has them by category, with ' +
            'money out positive and money in negative. Payments to people (Venmo, Zelle), ' +
            'cash withdrawals and checks are often in there as TRANSFER_OUT_..., so mention a large ' +
            'amount that could be spending.\n' +
            "- `coverage` is how far each bank's data goes. Say so if the period asked about starts " +
            'before `earliestTransaction`, or if a bank is out of date (an old or null ' +
            '`transactionsSyncedAt`, or ' +
            'a `status` other than ok).\n' +
            '- `omittedGroups` is how many groups were over `limit`. `totals` still has them.\n' +
            CATEGORIES,
          inputSchema: z.object({
            ...filters,
            groupBy: spendingGroupSchema
              .optional()
              .describe(
                'What to split the total by. Leave out for just the total.',
              ),
            limit: z
              .number()
              .int()
              .min(1)
              .max(500)
              .default(50)
              .describe(
                'The most groups to return: the largest, or by month the latest.',
              ),
          }),
          annotations: { readOnlyHint: true },
        },
        (query) => procedureResult(api.getSpending({ query })),
      );

      server.registerTool(
        'finance_list_transactions',
        {
          title: 'List transactions',
          description:
            "The user's bank and card transactions, newest first, a page at a time. For looking at " +
            'individual ones; finance_get_spending adds them up. `amount` is positive for money out ' +
            '(a purchase) and negative for money in (a refund, a paycheck). Transfers and card ' +
            'payments are included, and show up once in each account they touch. If `nextCursor` ' +
            "isn't null there are more: pass it as `cursor` with the same filters.\n" +
            `${CATEGORIES} There are also INCOME, TRANSFER_IN, TRANSFER_OUT and LOAN_DISBURSEMENTS.`,
          inputSchema: z.object({
            ...filters,
            limit: z.number().int().min(1).max(200).default(50),
            cursor: z
              .string()
              .min(1)
              .optional()
              .describe('`nextCursor` from the previous page.'),
          }),
          annotations: { readOnlyHint: true },
        },
        (query) =>
          procedureResult(api.getTransactions({ query }).then(toModelPage)),
      );

      server.registerTool(
        'finance_get_accounts',
        {
          title: 'Get accounts and balances',
          description:
            "The user's linked institutions (`items`) and the accounts at each, with balances as of " +
            'the last sync. `current` is what is in a depository or investment account, but what is ' +
            'owed on a credit or loan account, so net worth is the first kind minus the second. ' +
            'Any balance can be null. Times are milliseconds since the epoch. An item whose `status` ' +
            "isn't ok has stopped updating, and only the user can reconnect it, in the finance web app.",
          annotations: { readOnlyHint: true },
        },
        () => procedureResult(api.getOverview()),
      );
    },
  };
}
