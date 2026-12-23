import type { Spending, SpendingGroup } from '@projects/finance-contracts';

export type SpendingTransaction = {
  accountId: string;
  /** Null if the account is gone. */
  accountName: string | null;
  /** Plaid's sign: positive is money out of the account. */
  amount: number;
  currency: string | null;
  /** YYYY-MM-DD. */
  date: string;
  name: string;
  merchantName: string | null;
  categoryPrimary: string | null;
  categoryDetailed: string | null;
};

/** Money moving between accounts, or coming in. LOAN_DISBURSEMENTS is only in Plaid's newer categories. */
const NOT_SPENDING = new Set([
  'INCOME',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'LOAN_DISBURSEMENTS',
]);

/** The card's own purchases are the spending; counting its payments too would double them. */
const CARD_PAYMENT = 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT';

/**
 * Whether a transaction is spending, or a refund that takes away from it. Money in is a refund in an
 * ordinary category, but not where it would hide spending:
 * - a loan payment, when it's the loan account's side of a payment also seen leaving checking;
 * - without a known category (null, or Plaid's OTHER), where it could as well be income.
 */
function isSpending({
  amount,
  categoryPrimary,
  categoryDetailed,
}: SpendingTransaction): boolean {
  if (categoryPrimary && NOT_SPENDING.has(categoryPrimary)) return false;
  if (categoryDetailed === CARD_PAYMENT) return false;
  if (amount >= 0) return true;
  return (
    categoryPrimary !== null &&
    categoryPrimary !== 'OTHER' &&
    categoryPrimary !== 'LOAN_PAYMENTS'
  );
}

const groupKey: Record<
  SpendingGroup,
  (transaction: SpendingTransaction) => string | null
> = {
  category: ({ categoryPrimary }) => categoryPrimary,
  detailedCategory: ({ categoryDetailed }) => categoryDetailed,
  merchant: ({ merchantName, name }) => merchantName ?? name,
  account: ({ accountId }) => accountId,
  month: ({ date }) => date.slice(0, 7),
};

type Sum = {
  key: string | null;
  currency: string | null;
  amount: number;
  transactions: number;
  /** The first transaction in it. */
  first: SpendingTransaction;
};

/** Adds up `transactions` per key and currency, largest first. */
function sumBy(
  transactions: SpendingTransaction[],
  keyOf: (transaction: SpendingTransaction) => string | null,
): Sum[] {
  const sums = new Map<string, Sum>();
  for (const transaction of transactions) {
    const { currency, amount } = transaction;
    const key = keyOf(transaction);
    const id = JSON.stringify([key, currency]);
    const sum = sums.get(id);
    if (sum) {
      sum.amount += amount;
      sum.transactions++;
    } else {
      sums.set(id, {
        key,
        currency,
        amount,
        transactions: 1,
        first: transaction,
      });
    }
  }
  return [...sums.values()]
    .map((sum) => ({ ...sum, amount: roundMoney(sum.amount) }))
    .sort((a, b) => b.amount - a.amount);
}

/** Drops what adding doubles leaves behind, keeping more places than any currency's minor unit. */
const roundMoney = (amount: number) => Math.round(amount * 1e4) / 1e4;

/** Everything in a Spending but its coverage. */
export function summarizeSpending(
  transactions: SpendingTransaction[],
  { groupBy, limit }: { groupBy?: SpendingGroup; limit: number },
): Omit<Spending, 'coverage'> {
  const spending = transactions.filter(isSpending);
  const notCounted = transactions.filter(
    (transaction) => !isSpending(transaction),
  );

  const all = groupBy ? sumBy(spending, groupKey[groupBy]) : [];
  let groups = all.slice(0, limit);
  if (groupBy === 'month') {
    all.sort((a, b) => (a.key ?? '').localeCompare(b.key ?? ''));
    groups = all.slice(-limit);
  }

  return {
    totals: sumBy(spending, () => null).map(
      ({ currency, amount, transactions }) => ({
        currency,
        amount,
        transactions,
      }),
    ),
    groups: groups.map(({ key, currency, amount, transactions, first }) => ({
      key,
      label: groupBy === 'account' ? first.accountName : null,
      currency,
      amount,
      transactions,
    })),
    omittedGroups: Math.max(0, all.length - limit),
    notCounted: sumBy(
      notCounted,
      ({ categoryDetailed, categoryPrimary }) =>
        categoryDetailed ?? categoryPrimary,
    ).map(({ key, currency, amount, transactions }) => ({
      category: key,
      currency,
      amount,
      transactions,
    })),
  };
}
