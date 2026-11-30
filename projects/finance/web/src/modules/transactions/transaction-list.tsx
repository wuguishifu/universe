import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from '@libs/web-ui';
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
          <ItemGroup className="gap-0 rounded-lg border">
            {onDay.map((transaction, i) => (
              <TransactionRow
                key={transaction.transactionId}
                transaction={transaction}
                separated={i > 0}
              />
            ))}
          </ItemGroup>
        </section>
      ))}
    </div>
  );
}

function TransactionRow({
  transaction,
  separated,
}: {
  transaction: Transaction;
  separated: boolean;
}) {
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
    <>
      {separated && <ItemSeparator className="my-0" />}
      <Item role="listitem" size="sm">
        <ItemMedia>
          <Avatar>
            {transaction.logoUrl && (
              <AvatarImage src={transaction.logoUrl} alt="" />
            )}
            <AvatarFallback className="text-xs font-medium uppercase">
              {title.charAt(0)}
            </AvatarFallback>
          </Avatar>
        </ItemMedia>
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="max-w-full">
            <span className="truncate">{title}</span>
            {transaction.pending && <Badge variant="outline">Pending</Badge>}
          </ItemTitle>
          <ItemDescription className="truncate text-xs">
            {details.join(' · ')}
          </ItemDescription>
        </ItemContent>
        <p className="shrink-0 text-sm font-medium tabular-nums">
          {moneyIn ? '+' : '−'}
          {formatMoney(Math.abs(transaction.amount), currency)}
        </p>
      </Item>
    </>
  );
}
