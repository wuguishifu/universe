# finance-service

Links institutions through Plaid for finance-web, syncs their balances, and owns finance's data in
Postgres (the `finance` schema). It's the only place that has Plaid's secret, `PLAID_TOKEN_KEY` and
the database, so it's the only place a token or a balance can be read. See [LINK.md](../LINK.md) for
how linking works.

## How it works

```plaintext
browser ──► finance-web (Vercel) ── server actions, as the signed-in user
              │  Authorization: Bearer <Convex Auth JWT>   (convexAuthNextjsToken)
              │  CF-Access-Client-Id / -Secret             (Cloudflare tunnel + Access)
              ▼
            finance-service (k8s, tailnet)
              1. ConvexJwtGuard: checks the JWT against ${CONVEX_SITE_URL}/.well-known/jwks.json;
                 the user is the token's subject (<userId>|<sessionId>). Then asks convex, with the
                 same token, whether that user has a `finance` grant (api.access.viewer.status)
              2. Plaid: link.createToken / item.exchangePublicToken / item.get / item.remove
              3. AES-256-GCM with PLAID_TOKEN_KEY, bound to userId + itemId
              4. Postgres: finance.items / accounts / balance_snapshots (FinanceStoreService)
```

Convex only holds users and their grants. Nothing in finance's tables is reachable from a browser:
finance-web renders what `GET /api/overview` returns, in server components.

| route                   |                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `GET /api/overview`     | the user's items (never their tokens) and accounts                                    |
| `GET /api/transactions` | transactions, newest first, 50-500 a page (`cursor`, optional `accountId`)            |
| `GET /api/history`      | net worth and each item's value per day, from the balance snapshots                   |
| `POST /api/link-token`  | a Link token for `bank` or `investments` (see `link-products.ts`)                     |
| `POST /api/items`       | exchanges Link's public token and saves the item; removes it at Plaid if saving fails |
| `DELETE /api/items/:id` | `item.remove` at Plaid (stops billing), then deletes the item and its data            |
| `POST /api/sync`        | refreshes the user's accounts, balances and transactions                              |

Balances: `SyncService` copies `accounts.get` into `finance.accounts`, plus one
`finance.balance_snapshots` row per account per UTC day, since Plaid keeps no balance history. It
runs right after linking, every 6 hours for every user, and on the web app's Refresh button.
`accounts.get` returns the balances Plaid last fetched and is free; `accounts.getBalance` is
real-time but billed per call, so it isn't used. A Plaid error on sync sets the item's status
(`login_required` for `ITEM_LOGIN_REQUIRED`, otherwise `error`), and the next good sync clears it.

Transactions: for items with the `transactions` product (bank and credit), the same sync pages
through `transactions.sync` from the item's stored cursor and saves the added, modified and removed
transactions with the new cursor, in one database transaction with the balances. The first sync
gets up to 730 days (requested at link time). Plaid takes a few minutes to pull them after linking,
and until then the cursor stays put. A failure there only skips this round's transactions, unless
the login broke.

History: `GET /api/history` turns the daily snapshots into net worth and per-item series
([history.ts](src/modules/store/history.ts)). Days without a sync carry the last balance forward,
for accounts that still exist; a closed account stops at its last snapshot.

The contract is in [finance-contracts](../contracts/src/lib/root.ts). The schema is in
[postgres-db](../../../platform/postgres/db/src/schemas/finance.ts); change it and generate a
migration as described in [postgres-utils](../../../platform/postgres/utils/README.md). Removing an
item cascades to its accounts and snapshots.

Ciphertexts look like `v1:<iv>:<tag>:<ciphertext>` (base64url). The AAD is
`finance-item:<userId>:<itemId>`, so a ciphertext moved onto another row won't decrypt.
`nx test finance-service` covers this.

## Setup

1. Infisical:
   - `platform/postgres`: `UNIVERSE_DB_CONNECTION_STRING` (shared with the other services).
   - `projects/finance/common`: `PLAID_CLIENT_ID`, `PLAID_CLIENT_SECRET`, `PLAID_ENV` (already there
     for finance-sandbox).
   - `projects/finance/service`: `PLAID_TOKEN_KEY` (`openssl rand -base64 32`). Use a different key
     per environment. Losing or changing it makes every stored token unreadable, and every item has
     to be linked again. Keep it out of the database's backups: they hold the ciphertexts.
2. Postgres: run the migrations (`nx migrate:run postgres-utils` locally; `nx docker postgres-utils`
   if you don't have the local database yet).
3. Convex Auth, on the convex deployment (dev and prod), from `platform/convex/app`:
   - Its keys, from the repo root: `node tools/scripts/convex-auth-keys.mjs` sets `JWT_PRIVATE_KEY` and
     `JWKS` on dev; add `--prod` for prod. Running it again rotates them and signs everyone out.
     (Not `npx @convex-dev/auth`: it would rewrite the auth files that are already set up.)
   - The rest (Resend, `SITE_URL`, your first admin grant) is in
     [@libs/web-auth](../../../libs/web/auth/README.md). Then invite yourself to `finance` in admin-web.
4. `nx setup environment` writes `.env.local` (plus `CONVEX_URL` and `CONVEX_SITE_URL` for dev), then
   `nx serve finance-service`. It listens on 3013.

In prod `CONVEX_URL` and `CONVEX_SITE_URL` come from `platform/convex/app`, like the other services.
It runs on the cluster behind the tailnet. finance-web reaches it through the Cloudflare tunnel with
an Access service token. Plaid's webhooks can't reach it through Access, so there are none yet.

## Fake data

`nx seed finance-service` fills your local database with a year of made-up connections, balances
and transactions for the charts and pages (see [seed.ts](src/dev/seed.ts) for the options). It
only writes to a database on localhost, replaces its own data when run again, and
`--args="--clear"` removes it. The fake connections can't sync, so Refresh lists them as failing.

## Not built yet

- Investment transactions and holdings, and liabilities details (APRs, due dates).
- Reconnecting (Link update mode) for items whose status isn't `ok`. For now: disconnect and link again.
- Linking on mobile web: OAuth institutions need a registered `redirect_uri` and a page that reopens
  Link with `receivedRedirectUri`.
