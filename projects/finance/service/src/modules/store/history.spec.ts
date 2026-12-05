import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildHistory, type HistorySnapshot } from './history.ts';

const snapshot = (
  overrides: Partial<HistorySnapshot> &
    Pick<HistorySnapshot, 'accountId' | 'date'>,
): HistorySnapshot => ({
  itemId: 'bank',
  type: 'depository',
  current: 100,
  isoCurrencyCode: 'USD',
  unofficialCurrencyCode: null,
  ...overrides,
});

const items = [
  { itemId: 'bank', institutionName: 'Bank' },
  { itemId: 'card', institutionName: 'Card' },
];

describe('buildHistory', () => {
  it('is empty without snapshots', () => {
    const history = buildHistory({
      items,
      snapshots: [],
      activeAccountIds: new Set(),
    });
    assert.deepEqual(history.netWorth, []);
    assert.deepEqual(
      history.items.map((item) => item.points),
      [[], []],
    );
  });

  it('subtracts what is owed and carries balances over missed days', () => {
    const history = buildHistory({
      items,
      snapshots: [
        snapshot({ accountId: 'checking', date: '2026-11-01', current: 1000 }),
        snapshot({ accountId: 'checking', date: '2026-11-03', current: 1200 }),
        snapshot({
          accountId: 'visa',
          itemId: 'card',
          type: 'credit',
          date: '2026-11-02',
          current: 300.1,
        }),
      ],
      activeAccountIds: new Set(['checking', 'visa']),
    });

    assert.deepEqual(history.netWorth, [
      { date: '2026-11-01', value: 1000 },
      { date: '2026-11-02', value: 699.9 },
      { date: '2026-11-03', value: 899.9 },
    ]);
    const [bank, card] = history.items;
    assert.equal(bank?.liability, false);
    assert.deepEqual(bank?.points, [
      { date: '2026-11-01', value: 1000 },
      { date: '2026-11-02', value: 1000 },
      { date: '2026-11-03', value: 1200 },
    ]);
    // A card-only item charts its balance, so more owed is further below zero.
    assert.equal(card?.liability, true);
    assert.deepEqual(card?.points, [
      { date: '2026-11-02', value: -300.1 },
      { date: '2026-11-03', value: -300.1 },
    ]);
  });

  it('stops counting an account Plaid no longer returns after its last snapshot', () => {
    const history = buildHistory({
      items,
      snapshots: [
        snapshot({ accountId: 'checking', date: '2026-11-01', current: 10 }),
        snapshot({ accountId: 'closed', date: '2026-11-01', current: 5 }),
        snapshot({ accountId: 'checking', date: '2026-11-03', current: 10 }),
      ],
      activeAccountIds: new Set(['checking']),
    });
    assert.deepEqual(history.netWorth, [
      { date: '2026-11-01', value: 15 },
      { date: '2026-11-02', value: 10 },
      { date: '2026-11-03', value: 10 },
    ]);
  });

  it('leaves out other currencies and missing balances', () => {
    const history = buildHistory({
      items,
      snapshots: [
        snapshot({ accountId: 'checking', date: '2026-11-01', current: 10 }),
        snapshot({
          accountId: 'euros',
          date: '2026-11-01',
          isoCurrencyCode: 'EUR',
        }),
        snapshot({ accountId: 'unknown', date: '2026-11-01', current: null }),
      ],
      activeAccountIds: new Set(['checking', 'euros', 'unknown']),
    });
    assert.deepEqual(history.netWorth, [{ date: '2026-11-01', value: 10 }]);
  });

  it('treats an item with an asset as net value, not owed', () => {
    const history = buildHistory({
      items,
      snapshots: [
        snapshot({ accountId: 'checking', date: '2026-11-01', current: 50 }),
        snapshot({
          accountId: 'visa',
          type: 'credit',
          date: '2026-11-01',
          current: 80,
        }),
      ],
      activeAccountIds: new Set(['checking', 'visa']),
    });
    assert.equal(history.items[0]?.liability, false);
    assert.deepEqual(history.items[0]?.points, [
      { date: '2026-11-01', value: -30 },
    ]);
  });
});
