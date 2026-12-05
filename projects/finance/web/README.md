# finance-web

The finance dashboard (Next.js):

- **Overview** (`/`): net worth, totals for cash, investments, credit card debt and loans, and net
  worth over time.
- **Accounts** (`/accounts`): each connection's value over time and its accounts' balances.
- **Transactions** (`/transactions`): bank and credit card transactions, newest first, by account.
- **Settings**: link, reconnect or disconnect institutions.

Charts are plain SVG ([history-chart.tsx](src/modules/charts/history-chart.tsx)), with a
crosshair, keyboard arrows and a table view.

- **Auth** is the shared invite-only Convex Auth from [@libs/web-auth](../../../libs/web/auth/README.md).
  Only users with a `finance` grant can use the app. [proxy.ts](src/proxy.ts) sends signed-out
  visitors to `/sign-in` and anyone without the grant to `/no-access`. finance-service checks the
  grant too.
- **Linking** happens in [finance-service](../service/README.md). The server actions in
  [actions.ts](src/modules/connections/actions.ts) forward the user's Convex Auth JWT to it, and the
  browser only opens Plaid Link with the link token it returns. This app never has Plaid's secret or
  the token key.
- **Data** comes from finance-service. Server components load it through
  [call.ts](src/modules/finance-service/call.ts); the browser never talks to the service or the
  database. Actions that change something (link, reconnect, disconnect, Refresh) call `refresh()` so
  the page reloads. Nothing is live: a scheduled sync shows on the next load.

## Setup

1. Environment (see [.env.example](.env.example)): `FINANCE_SERVICE_URL` (locally
   `http://localhost:3013`). `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` are optional, for a
   service behind Cloudflare Access.
2. `nx setup environment`, then `nx serve finance-web` (port 4204).

Link from a desktop browser; see finance-service's README for what mobile needs.
