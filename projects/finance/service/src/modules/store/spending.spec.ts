import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type SpendingTransaction, summarizeSpending } from './spending.ts';

const transaction = (
  amount: number,
  category: string | null,
  overrides: Partial<SpendingTransaction> = {},
): SpendingTransaction => ({
  accountId: 'checking',
  accountName: 'Checking',
  amount,
  currency: 'USD',
  date: '2026-01-15',
  name: 'SOMETHING',
  merchantName: null,
  categoryPrimary: category,
  categoryDetailed: category && `${category}_DETAIL`,
  ...overrides,
});

const total = (transactions: SpendingTransaction[]) =>
  summarizeSpending(transactions, { limit: 50 }).totals;

describe('summarizeSpending', () => {
  it('is empty without transactions', () => {
    assert.deepEqual(summarizeSpending([], { groupBy: 'month', limit: 50 }), {
      totals: [],
      groups: [],
      omittedGroups: 0,
      notCounted: [],
    });
  });

  it('takes refunds off what was spent, without rounding errors', () => {
    assert.deepEqual(
      total([
        transaction(0.1, 'FOOD_AND_DRINK'),
        transaction(0.2, 'FOOD_AND_DRINK'),
        transaction(-0.05, 'FOOD_AND_DRINK'),
      ]),
      [{ currency: 'USD', amount: 0.25, transactions: 3 }],
    );
  });

  it("doesn't count transfers, income or either side of a card payment", () => {
    const cardPayment = {
      categoryDetailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
    };
    const summary = summarizeSpending(
      [
        transaction(40, 'FOOD_AND_DRINK', { accountId: 'card' }),
        transaction(40, 'LOAN_PAYMENTS', cardPayment),
        transaction(-40, 'LOAN_PAYMENTS', {
          ...cardPayment,
          accountId: 'card',
        }),
        transaction(-3000, 'INCOME'),
        transaction(500, 'TRANSFER_OUT'),
        transaction(-500, 'TRANSFER_IN'),
        transaction(-900, 'LOAN_DISBURSEMENTS'),
      ],
      { limit: 50 },
    );
    assert.deepEqual(summary.totals, [
      { currency: 'USD', amount: 40, transactions: 1 },
    ]);
    assert.deepEqual(summary.notCounted, [
      {
        category: 'TRANSFER_OUT_DETAIL',
        currency: 'USD',
        amount: 500,
        transactions: 1,
      },
      {
        category: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
        currency: 'USD',
        amount: 0,
        transactions: 2,
      },
      {
        category: 'TRANSFER_IN_DETAIL',
        currency: 'USD',
        amount: -500,
        transactions: 1,
      },
      {
        category: 'LOAN_DISBURSEMENTS_DETAIL',
        currency: 'USD',
        amount: -900,
        transactions: 1,
      },
      {
        category: 'INCOME_DETAIL',
        currency: 'USD',
        amount: -3000,
        transactions: 1,
      },
    ]);
  });

  it("counts a loan payment once when the loan's own account is linked", () => {
    assert.deepEqual(
      total([
        transaction(420, 'LOAN_PAYMENTS'),
        transaction(-420, 'LOAN_PAYMENTS', { accountId: 'loan' }),
      ]),
      [{ currency: 'USD', amount: 420, transactions: 1 }],
    );
  });

  it('counts uncategorized money out, but not money in', () => {
    assert.deepEqual(
      total([
        transaction(10, null),
        transaction(-1000, null),
        transaction(5, 'OTHER'),
        transaction(-1000, 'OTHER'),
      ]),
      [{ currency: 'USD', amount: 15, transactions: 2 }],
    );
  });

  it('keeps currencies apart', () => {
    assert.deepEqual(
      total([
        transaction(10, 'TRAVEL'),
        transaction(20, 'TRAVEL', { currency: 'EUR' }),
      ]),
      [
        { currency: 'EUR', amount: 20, transactions: 1 },
        { currency: 'USD', amount: 10, transactions: 1 },
      ],
    );
  });

  it('limits months to the latest, in order, and merchants to the largest', () => {
    const transactions = [
      transaction(1, 'TRAVEL', { date: '2026-02-01', name: 'BUS' }),
      transaction(9, 'TRAVEL', { date: '2026-01-31', merchantName: 'Rail' }),
      transaction(20, 'TRAVEL', { date: '2026-03-01', merchantName: 'Air' }),
    ];
    assert.deepEqual(
      summarizeSpending(transactions, {
        groupBy: 'month',
        limit: 50,
      }).groups.map(({ key, amount }) => [key, amount]),
      [
        ['2026-01', 9],
        ['2026-02', 1],
        ['2026-03', 20],
      ],
    );

    const latestMonths = summarizeSpending(transactions, {
      groupBy: 'month',
      limit: 2,
    });
    assert.deepEqual(
      latestMonths.groups.map(({ key }) => key),
      ['2026-02', '2026-03'],
    );
    assert.equal(latestMonths.omittedGroups, 1);

    const byMerchant = summarizeSpending(transactions, {
      groupBy: 'merchant',
      limit: 2,
    });
    assert.deepEqual(
      byMerchant.groups.map(({ key }) => key),
      ['Air', 'Rail'],
    );
    assert.equal(byMerchant.omittedGroups, 1);
    // the total still has everything
    assert.equal(byMerchant.totals[0]?.amount, 30);
  });
});
