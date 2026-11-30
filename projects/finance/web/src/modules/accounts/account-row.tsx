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
    <li className="space-y-2 py-2.5 first:pt-0 last:pb-0">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{account.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {details.join(' · ')}
          </p>
        </div>
        <div className="text-right">
          <p className="text-sm font-medium tabular-nums">
            {account.current === null
              ? '—'
              : formatMoney(account.current, currency)}
          </p>
          <SecondaryBalance account={account} currency={currency} />
        </div>
      </div>
      {utilization !== null && account.limit && (
        <div className="space-y-1">
          <Meter value={utilization} label={`${account.name} credit used`} />
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatPercent(utilization)} of{' '}
            {formatMoney(account.limit, currency, { cents: false })} limit
          </p>
        </div>
      )}
    </li>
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
