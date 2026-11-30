import type { Transaction } from '@projects/finance-contracts';

import { formatDay, formatMoney } from '../format';

/** FOOD_AND_DRINK → Food and drink. */
const humanize = (category: string) =>
  category.charAt(0) + category.slice(1).toLowerCase().replaceAll('_', ' ');

/** Transactions under a heading per day, newest first (the order they come in). */
export function TransactionList({
  transactions,
}: {
  transactions: Transaction[];
}) {
  const days: { date: string; transactions: Transaction[] }[] = [];
  for (const transaction of transactions) {
    const day = days[days.length - 1];
    if (day?.date === transaction.date) day.transactions.push(transaction);
    else days.push({ date: transaction.date, transactions: [transaction] });
  }

  return (
    <div className="space-y-6">
      {days.map(({ date, transactions: onDay }) => (
        <section key={date} aria-label={formatDay(date, 'long')}>
          <h2 className="mb-2 text-xs font-medium text-muted-foreground">
            {formatDay(date, 'long')}
          </h2>
          <ul className="divide-y rounded-lg border">
            {onDay.map((transaction) => (
              <TransactionRow
                key={transaction.transactionId}
                transaction={transaction}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function TransactionRow({ transaction }: { transaction: Transaction }) {
  const title = transaction.merchantName ?? transaction.name;
  const currency =
    transaction.isoCurrencyCode ?? transaction.unofficialCurrencyCode ?? 'USD';
  // Plaid's sign: positive is money out.
  const moneyIn = transaction.amount < 0;
  const account = [
    transaction.accountName ?? transaction.institutionName,
    transaction.accountMask && `••${transaction.accountMask}`,
  ]
    .filter(Boolean)
    .join(' ');
  const details = [
    transaction.categoryPrimary && humanize(transaction.categoryPrimary),
    account,
  ].filter(Boolean);

  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      {transaction.logoUrl ? (
        // Plaid's merchant logos are small and come from its CDN, so a plain <img>.
        <img
          src={transaction.logoUrl}
          alt=""
          className="size-8 shrink-0 rounded-full border object-cover"
        />
      ) : (
        <div
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground uppercase"
        >
          {title.charAt(0)}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{title}</span>
          {transaction.pending && (
            <span className="shrink-0 rounded border px-1.5 text-[11px] font-normal text-muted-foreground">
              Pending
            </span>
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {details.join(' · ')}
        </p>
      </div>
      <p className="shrink-0 text-sm font-medium tabular-nums">
        {moneyIn ? '+' : '−'}
        {formatMoney(Math.abs(transaction.amount), currency)}
      </p>
    </li>
  );
}
