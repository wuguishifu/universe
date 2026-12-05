import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from '@libs/web-ui';

import { formatMoney, formatPercent } from '../format';
import { Meter } from '../overview/meter';
import { currencyOf, type OverviewAccount } from '../overview/summarize';

/** One account's balance; a credit card's also shows how much of its limit is used. */
export function AccountRow({
  account,
  showInstitution = true,
}: {
  account: OverviewAccount;
  /** Off where the institution is already in a heading. */
  showInstitution?: boolean;
}) {
  const currency = currencyOf(account);
  const utilization =
    account.type === 'credit' && account.limit && account.current !== null
      ? account.current / account.limit
      : null;
  const details = [
    showInstitution && account.institutionName,
    account.mask && `••${account.mask}`,
    account.subtype,
  ].filter(Boolean);

  return (
    <Item role="listitem" size="sm" className="px-0">
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="block max-w-full truncate">
          {account.name}
        </ItemTitle>
        <ItemDescription className="truncate text-xs">
          {details.join(' · ')}
        </ItemDescription>
      </ItemContent>
      <ItemContent className="items-end gap-0.5 text-right">
        <p className="text-sm font-medium tabular-nums">
          {account.current === null
            ? '—'
            : formatMoney(account.current, currency)}
        </p>
        <SecondaryBalance account={account} currency={currency} />
      </ItemContent>
      {utilization !== null && account.limit && (
        <ItemFooter className="flex-col items-stretch gap-1">
          <Meter value={utilization} label={`${account.name} credit used`} />
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatPercent(utilization)} of{' '}
            {formatMoney(account.limit, currency, { cents: false })} limit
          </p>
        </ItemFooter>
      )}
    </Item>
  );
}

/** Available balance for cash when it differs (pending transactions), available credit for lines of credit. */
function SecondaryBalance({
  account,
  currency,
}: {
  account: OverviewAccount;
  currency: string;
}) {
  if (account.available === null || account.available === account.current) {
    return null;
  }
  if (account.type === 'depository') {
    return (
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatMoney(account.available, currency)} available
      </p>
    );
  }
  if (account.type === 'loan' && account.limit) {
    return (
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatMoney(account.available, currency)} available to draw
      </p>
    );
  }
  return null;
}
