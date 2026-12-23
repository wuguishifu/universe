/* eslint-disable no-console -- a command-line script */

/**
 * Fills the local database with made-up finance data, so the charts and pages have something to
 * show: four connections (checking, savings, two credit cards, an auto loan, a brokerage, a Roth
 * IRA and a 401(k)), a daily balance history, and the transactions behind the bank and card
 * balances. Balances follow from the transactions, so the numbers add up.
 *
 *   nx seed finance-service
 *   nx seed finance-service --args="--days 730 --seed 7"
 *   nx seed finance-service --args="--clear"
 *
 * - `--user <id>`: whose data it is (a Convex `users` id). Defaults to the only user who has items.
 * - `--days <n>`: how much history, up to 730 (default 365), ending today.
 * - `--seed <n>`: for different, but repeatable, numbers (default 1).
 * - `--clear`: only remove the seeded data.
 *
 * Only runs against a database on localhost. The seeded items' ids start with `seed-`, and running
 * it again replaces them. Their access tokens are fake, so Refresh reports them as failing.
 */
import { and, eq, like } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';

import {
  financeAccounts,
  financeBalanceSnapshots,
  financeItems,
  financeTransactions,
} from '@projects/finance-db-schema';

const SEED_PREFIX = 'seed-';
const FAKE_TOKEN = 'seed:not-a-real-token';
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 1000;

// MARK: arguments and safety

const { values: args } = parseArgs({
  options: {
    user: { type: 'string' },
    days: { type: 'string', default: '365' },
    seed: { type: 'string', default: '1' },
    clear: { type: 'boolean', default: false },
  },
});

const days = Number(args.days);
if (!Number.isInteger(days) || days < 2 || days > 730) {
  throw new Error('--days must be a whole number from 2 to 730');
}

const envFile = resolve('.env.local');
if (existsSync(envFile)) loadEnvFile(envFile);
const envConnectionString = process.env.UNIVERSE_DB_CONNECTION_STRING;
if (!envConnectionString) {
  throw new Error(
    'UNIVERSE_DB_CONNECTION_STRING is not set. Run `nx setup environment` first.',
  );
}
const connectionString: string = envConnectionString;
const host = new URL(connectionString).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
  throw new Error(
    `Refusing to seed ${host}: this script only writes to a local database.`,
  );
}

// MARK: random numbers

/** Park-Miller: repeatable for the same --seed. */
let state = (Number(args.seed) * 48271) % 2147483647 || 1;
const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
const between = (low: number, high: number) => low + random() * (high - low);
const chance = (probability: number) => random() < probability;
const pick = <T>(items: readonly [T, ...T[]]): T =>
  items[Math.floor(random() * items.length)] ?? items[0];
/** Standard normal, Box-Muller. */
const gaussian = () =>
  Math.sqrt(-2 * Math.log(random() || 1e-9)) * Math.cos(2 * Math.PI * random());
const cents = (value: number) => Math.round(value * 100) / 100;

// MARK: the made-up institutions

type ItemSpec = {
  itemId: string;
  name: string;
  kind: 'bank' | 'investments';
  products: string[];
};
type AccountSpec = {
  accountId: string;
  itemId: string;
  name: string;
  type: 'depository' | 'credit' | 'loan' | 'investment';
  subtype: string;
  mask: string;
  /** Opening balance: what's in it, or what's owed. */
  balance: number;
  limit?: number;
};

const ITEMS = {
  bank: {
    itemId: `${SEED_PREFIX}credit-union`,
    name: 'Seed Credit Union',
    kind: 'bank',
    products: ['transactions', 'liabilities'],
  },
  card: {
    itemId: `${SEED_PREFIX}card-services`,
    name: 'Seed Card Services',
    kind: 'bank',
    products: ['transactions', 'liabilities'],
  },
  brokerage: {
    itemId: `${SEED_PREFIX}brokerage`,
    name: 'Seed Brokerage',
    kind: 'investments',
    products: ['investments'],
  },
  retirement: {
    itemId: `${SEED_PREFIX}retirement`,
    name: 'Seed Retirement',
    kind: 'investments',
    products: ['investments'],
  },
} as const satisfies Record<string, ItemSpec>;

const account = (
  key: string,
  item: ItemSpec,
  spec: Omit<AccountSpec, 'accountId' | 'itemId'>,
): AccountSpec => ({
  ...spec,
  accountId: `${SEED_PREFIX}${key}`,
  itemId: item.itemId,
});

const ACCOUNTS = {
  checking: account('checking', ITEMS.bank, {
    name: 'Everyday Checking',
    type: 'depository',
    subtype: 'checking',
    mask: '0412',
    balance: 4200,
  }),
  savings: account('savings', ITEMS.bank, {
    name: 'High-Yield Savings',
    type: 'depository',
    subtype: 'savings',
    mask: '7731',
    balance: 12000,
  }),
  /** Closed partway through, to show history that stops. */
  holiday: account('holiday-savings', ITEMS.bank, {
    name: 'Holiday Savings',
    type: 'depository',
    subtype: 'savings',
    mask: '9020',
    balance: 2500,
  }),
  rewards: account('rewards-visa', ITEMS.bank, {
    name: 'Cash Rewards Visa',
    type: 'credit',
    subtype: 'credit card',
    mask: '5523',
    balance: 640,
    limit: 8000,
  }),
  auto: account('auto-loan', ITEMS.bank, {
    name: 'Auto Loan',
    type: 'loan',
    subtype: 'auto',
    mask: '3307',
    balance: 18500,
  }),
  travel: account('travel-card', ITEMS.card, {
    name: 'Travel Card',
    type: 'credit',
    subtype: 'credit card',
    mask: '1189',
    balance: 1200,
    limit: 15000,
  }),
  brokerage: account('brokerage', ITEMS.brokerage, {
    name: 'Individual Brokerage',
    type: 'investment',
    subtype: 'brokerage',
    mask: '6604',
    balance: 38000,
  }),
  roth: account('roth-ira', ITEMS.brokerage, {
    name: 'Roth IRA',
    type: 'investment',
    subtype: 'roth',
    mask: '6605',
    balance: 21000,
  }),
  retirement: account('401k', ITEMS.retirement, {
    name: '401(k)',
    type: 'investment',
    subtype: '401k',
    mask: '2218',
    balance: 54000,
  }),
} as const satisfies Record<string, AccountSpec>;

type AccountKey = keyof typeof ACCOUNTS;

type Merchant = {
  name: string;
  primary: string;
  detailed: string;
  low: number;
  high: number;
  channel: 'online' | 'in store';
};

const merchant = (
  name: string,
  primary: string,
  detailed: string,
  low: number,
  high: number,
  channel: Merchant['channel'] = 'in store',
): Merchant => ({
  name,
  primary,
  detailed: `${primary}_${detailed}`,
  low,
  high,
  channel,
});

const SHOPWELL = merchant(
  'Shopwell',
  'GENERAL_MERCHANDISE',
  'ONLINE_MARKETPLACES',
  12,
  180,
  'online',
);

const EVERYDAY: [Merchant, ...Merchant[]] = [
  merchant('Corner Coffee', 'FOOD_AND_DRINK', 'COFFEE', 4, 9),
  merchant('Corner Coffee', 'FOOD_AND_DRINK', 'COFFEE', 4, 9),
  merchant('Green Grocer', 'FOOD_AND_DRINK', 'GROCERIES', 25, 140),
  merchant('Green Grocer', 'FOOD_AND_DRINK', 'GROCERIES', 25, 140),
  merchant('Noodle House', 'FOOD_AND_DRINK', 'RESTAURANT', 14, 60),
  merchant('Taco Window', 'FOOD_AND_DRINK', 'FAST_FOOD', 9, 24),
  merchant('QuickFuel', 'TRANSPORTATION', 'GAS', 30, 65),
  merchant('Metro Transit', 'TRANSPORTATION', 'PUBLIC_TRANSIT', 2.75, 30),
  SHOPWELL,
  merchant('Pharma Plus', 'MEDICAL', 'PHARMACIES_AND_SUPPLEMENTS', 8, 45),
  merchant('Cinema 8', 'ENTERTAINMENT', 'TV_AND_MOVIES', 12, 40),
  merchant('Hardware Hub', 'HOME_IMPROVEMENT', 'HARDWARE', 10, 90),
];
const TRAVEL: [Merchant, ...Merchant[]] = [
  merchant('SkyHigh Airlines', 'TRAVEL', 'FLIGHTS', 180, 640, 'online'),
  merchant('Harbor Hotel', 'TRAVEL', 'LODGING', 140, 420, 'online'),
  merchant(
    'RideNow',
    'TRANSPORTATION',
    'TAXIS_AND_RIDE_SHARES',
    12,
    48,
    'online',
  ),
  merchant('Bistro Lumière', 'FOOD_AND_DRINK', 'RESTAURANT', 45, 160),
];
const SUBSCRIPTIONS = [
  {
    day: 3,
    merchant: merchant(
      'StreamFlix',
      'ENTERTAINMENT',
      'TV_AND_MOVIES',
      15.49,
      15.49,
      'online',
    ),
  },
  {
    day: 9,
    merchant: merchant(
      'Fit Club',
      'PERSONAL_CARE',
      'GYMS_AND_FITNESS_CENTERS',
      49,
      49,
    ),
  },
  {
    day: 22,
    merchant: merchant(
      'CloudBox',
      'GENERAL_SERVICES',
      'OTHER_GENERAL_SERVICES',
      2.99,
      2.99,
      'online',
    ),
  },
];

// MARK: simulation

type SeedTransaction = typeof financeTransactions.$inferInsert;
type SeedSnapshot = typeof financeBalanceSnapshots.$inferInsert;

const toDate = (day: number) => new Date(day).toISOString().slice(0, 10);
const today = Date.parse(`${toDate(Date.now())}T00:00:00Z`);
const start = today - (days - 1) * DAY_MS;

const ACCOUNT_KEYS = [
  'checking',
  'savings',
  'holiday',
  'rewards',
  'auto',
  'travel',
  'brokerage',
  'roth',
  'retirement',
] as const satisfies readonly AccountKey[];
/** Accounts still open at the end, which get an `accounts` row. */
const OPEN_KEYS = ACCOUNT_KEYS.filter((key) => key !== 'holiday');

/** Each account's balance as the simulation goes: what's in it, or what's owed. */
const balances: Record<AccountKey, number> = {
  checking: ACCOUNTS.checking.balance,
  savings: ACCOUNTS.savings.balance,
  holiday: ACCOUNTS.holiday.balance,
  rewards: ACCOUNTS.rewards.balance,
  auto: ACCOUNTS.auto.balance,
  travel: ACCOUNTS.travel.balance,
  brokerage: ACCOUNTS.brokerage.balance,
  roth: ACCOUNTS.roth.balance,
  retirement: ACCOUNTS.retirement.balance,
};
const closedOn = start + Math.floor(days * 0.55) * DAY_MS;
const transactions: SeedTransaction[] = [];
const snapshots: SeedSnapshot[] = [];
let transactionCount = 0;

/** Records a transaction and moves the balance: Plaid's sign, positive is money out. */
function post(
  key: AccountKey,
  day: number,
  amount: number,
  name: string,
  category: { primary: string; detailed: string },
  options: { merchantName?: string; channel?: string } = {},
) {
  const spec = ACCOUNTS[key];
  const rounded = cents(amount);
  // Out of a depository account lowers it; on a card or loan it raises what's owed.
  balances[key] = cents(
    balances[key] + (spec.type === 'depository' ? -rounded : rounded),
  );
  transactions.push({
    transactionId: `${SEED_PREFIX}txn-${String(++transactionCount).padStart(6, '0')}`,
    itemId: spec.itemId,
    accountId: spec.accountId,
    amount: rounded,
    isoCurrencyCode: 'USD',
    unofficialCurrencyCode: null,
    date: toDate(day),
    authorizedDate: toDate(day),
    name,
    merchantName: options.merchantName ?? null,
    categoryPrimary: category.primary,
    categoryDetailed: category.detailed,
    paymentChannel: options.channel ?? 'other',
    // The last two days haven't posted yet.
    pending: day > today - 2 * DAY_MS,
    pendingTransactionId: null,
    logoUrl: null,
  });
}

const buy = (key: AccountKey, day: number, shop: Merchant) =>
  post(key, day, between(shop.low, shop.high), shop.name.toUpperCase(), shop, {
    merchantName: shop.name,
    channel: shop.channel,
  });

const transfer = (
  from: AccountKey,
  to: AccountKey,
  day: number,
  amount: number,
) => {
  post(from, day, amount, `Transfer to ${ACCOUNTS[to].name}`, {
    primary: 'TRANSFER_OUT',
    detailed: 'TRANSFER_OUT_SAVINGS',
  });
  post(to, day, -amount, `Transfer from ${ACCOUNTS[from].name}`, {
    primary: 'TRANSFER_IN',
    detailed: 'TRANSFER_IN_SAVINGS',
  });
};

const payCard = (card: AccountKey, day: number, amount: number) => {
  if (amount <= 0) return;
  const category = {
    primary: 'LOAN_PAYMENTS',
    detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
  };
  post('checking', day, amount, `${ACCOUNTS[card].name} payment`, category);
  post(card, day, -amount, 'Payment - thank you', category);
};

// Paid every other Friday.
const firstPayday =
  start + ((5 - new Date(start).getUTCDay() + 7) % 7) * DAY_MS;
const statements: Partial<Record<AccountKey, number>> = {};
/** How much each investment account moves with the market. */
const MARKETS: [AccountKey, number][] = [
  ['brokerage', 1],
  ['roth', 0.9],
  ['retirement', 0.8],
];

for (let day = start; day <= today; day += DAY_MS) {
  const date = new Date(day);
  const dayOfMonth = date.getUTCDate();
  const lastOfMonth =
    new Date(day + DAY_MS).getUTCMonth() !== date.getUTCMonth();

  if (day >= firstPayday && ((day - firstPayday) / DAY_MS) % 14 === 0) {
    post('checking', day, -cents(between(3380, 3440)), 'ACME CORP PAYROLL', {
      primary: 'INCOME',
      detailed: 'INCOME_WAGES',
    });
    transfer('checking', 'savings', day, 500);
    balances.retirement += 420; // 401(k) contribution and match
  }
  if (dayOfMonth === 1) {
    post(
      'checking',
      day,
      1850,
      'PARKSIDE APARTMENTS',
      {
        primary: 'RENT_AND_UTILITIES',
        detailed: 'RENT_AND_UTILITIES_RENT',
      },
      { merchantName: 'Parkside Apartments' },
    );
    if (day < closedOn) transfer('checking', 'holiday', day, 150);
  }
  if (dayOfMonth === 12) {
    post(
      'checking',
      day,
      between(70, 160),
      'CITY POWER & LIGHT',
      {
        primary: 'RENT_AND_UTILITIES',
        detailed: 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY',
      },
      { merchantName: 'City Power & Light' },
    );
  }
  if (dayOfMonth === 18) {
    post(
      'checking',
      day,
      70,
      'FIBERNET',
      {
        primary: 'RENT_AND_UTILITIES',
        detailed: 'RENT_AND_UTILITIES_INTERNET_AND_CABLE',
      },
      { merchantName: 'FiberNet' },
    );
  }
  if (dayOfMonth === 20 && balances.auto > 0) {
    const interest = cents((balances.auto * 0.059) / 12);
    const payment = Math.min(420, balances.auto + interest);
    balances.auto = cents(balances.auto + interest);
    const category = {
      primary: 'LOAN_PAYMENTS',
      detailed: 'LOAN_PAYMENTS_CAR_PAYMENT',
    };
    post('checking', day, payment, 'Auto loan payment', category);
    post('auto', day, -payment, 'Payment - thank you', category);
  }
  // Statements close on the 25th and are paid in full on the 8th.
  if (dayOfMonth === 25) {
    statements.rewards = balances.rewards;
    statements.travel = balances.travel;
  }
  if (dayOfMonth === 8) {
    payCard('rewards', day, statements.rewards ?? 0);
    payCard('travel', day, statements.travel ?? 0);
  }
  if (day === closedOn) transfer('holiday', 'savings', day, balances.holiday);

  for (const { day: on, merchant: shop } of SUBSCRIPTIONS) {
    if (dayOfMonth === on) buy('rewards', day, shop);
  }
  const purchases = Math.floor(between(0, 3.4));
  for (let i = 0; i < purchases; i++) buy('rewards', day, pick(EVERYDAY));
  if (chance(0.25)) buy('checking', day, pick(EVERYDAY));
  if (chance(0.08)) buy('travel', day, pick(TRAVEL));
  if (chance(0.03)) {
    const shop = SHOPWELL;
    post('rewards', day, -between(15, 80), 'SHOPWELL REFUND', shop, {
      merchantName: shop.name,
      channel: shop.channel,
    });
  }
  if (lastOfMonth) {
    post('savings', day, -((balances.savings * 0.04) / 12), 'Interest paid', {
      primary: 'INCOME',
      detailed: 'INCOME_INTEREST_EARNED',
    });
  }

  // One market for all three, each with its own sensitivity and a little noise.
  const market = 0.00035 + 0.009 * gaussian();
  for (const [key, beta] of MARKETS) {
    balances[key] = cents(
      balances[key] * (1 + beta * market + 0.002 * gaussian()),
    );
  }

  // Each item misses a sync now and then (never today), as the real ones do.
  for (const item of Object.values(ITEMS)) {
    if (day !== today && chance(0.03)) continue;
    for (const key of ACCOUNT_KEYS) {
      const spec: AccountSpec = ACCOUNTS[key];
      if (spec.itemId !== item.itemId) continue;
      if (key === 'holiday' && day > closedOn) continue;
      snapshots.push({
        accountId: spec.accountId,
        itemId: spec.itemId,
        date: toDate(day),
        type: spec.type,
        ...balanceFields(key),
        recordedAt: new Date(day + 15 * 60 * 60 * 1000),
      });
    }
  }
}

function balanceFields(key: AccountKey) {
  const spec: AccountSpec = ACCOUNTS[key];
  const current = cents(balances[key]);
  return {
    current,
    available:
      spec.type === 'credit' && spec.limit
        ? cents(spec.limit - current)
        : spec.type === 'depository'
          ? current
          : null,
    limit: spec.limit ?? null,
    isoCurrencyCode: 'USD',
    unofficialCurrencyCode: null,
  };
}

// MARK: write

async function main() {
  const client = postgres(connectionString, { max: 1 });
  const db = drizzle(client);
  try {
    const userId = args.user ?? (await onlyUser(db));
    await db.transaction(async (tx) => {
      const removed = await tx
        .delete(financeItems)
        .where(
          and(
            eq(financeItems.userId, userId),
            like(financeItems.itemId, `${SEED_PREFIX}%`),
          ),
        )
        .returning({ itemId: financeItems.itemId });
      console.log(`Removed ${removed.length} seeded items for ${userId}`);
      if (args.clear) return;

      const now = new Date();
      await tx.insert(financeItems).values(
        Object.values(ITEMS).map((item) => ({
          itemId: item.itemId,
          userId,
          kind: item.kind,
          institutionId: 'seed',
          institutionName: item.name,
          products: [...item.products],
          encryptedAccessToken: FAKE_TOKEN,
          linkedAt: new Date(start),
          lastSyncedAt: now,
          transactionsSyncedAt: item.kind === 'bank' ? now : null,
        })),
      );
      await tx.insert(financeAccounts).values(
        OPEN_KEYS.map((key) => {
          const spec: AccountSpec = ACCOUNTS[key];
          return {
            accountId: spec.accountId,
            itemId: spec.itemId,
            name: spec.name,
            officialName: null,
            mask: spec.mask,
            type: spec.type,
            subtype: spec.subtype,
            ...balanceFields(key),
            syncedAt: now,
          };
        }),
      );
      for (let i = 0; i < snapshots.length; i += BATCH) {
        await tx
          .insert(financeBalanceSnapshots)
          .values(snapshots.slice(i, i + BATCH));
      }
      for (let i = 0; i < transactions.length; i += BATCH) {
        await tx
          .insert(financeTransactions)
          .values(transactions.slice(i, i + BATCH));
      }
    });
    if (args.clear) return;

    const owed = new Set(['credit', 'loan']);
    const netWorth = OPEN_KEYS.reduce(
      (total, key) =>
        total + (owed.has(ACCOUNTS[key].type) ? -balances[key] : balances[key]),
      0,
    );
    console.log(
      `Seeded ${Object.keys(ITEMS).length} items, ${OPEN_KEYS.length} accounts, ` +
        `${snapshots.length} snapshots and ${transactions.length} transactions over ${days} days ` +
        `(seeded net worth today: $${Math.round(netWorth).toLocaleString('en-US')})`,
    );
  } finally {
    await client.end();
  }
}

/** The one user with items, when --user isn't given. */
async function onlyUser(db: ReturnType<typeof drizzle>): Promise<string> {
  const users = await db
    .selectDistinct({ userId: financeItems.userId })
    .from(financeItems);
  const [only] = users;
  if (users.length === 1 && only) return only.userId;
  throw new Error(
    users.length
      ? `More than one user has items (${users.map((u) => u.userId).join(', ')}): pass --user <id>.`
      : "No user has items yet, so pass --user <id>: your id in Convex's `users` table " +
          '(pnpm nx convex convex-app -- data users).',
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
