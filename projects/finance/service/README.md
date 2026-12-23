# finance-service

Links institutions through Plaid for finance-web, syncs their balances and transactions, and owns
finance's data in Postgres (the `finance` schema). It's the only app with Plaid's secret,
`PLAID_TOKEN_KEY` and the database, so it's the only place a token or a balance can be read. See
[LINK.md](../LINK.md) for how linking and access tokens work.

## How it works

```plaintext
browser ──► finance-web ── server actions, as the signed-in user
              │  Authorization: Bearer <Convex Auth JWT>   (convexAuthNextjsToken)
              │  CF-Access-Client-Id / -Secret             (optional)
              ▼
            finance-service
              1. ConvexJwtGuard (@libs/nest-convex-auth): checks the JWT against
                 ${CONVEX_SITE_URL}/.well-known/jwks.json; the user is the token's subject
                 (<userId>|<sessionId>). Then asks Convex, with the same token, whether that user
                 has a `finance` grant (api.access.viewer.status)
              2. Plaid: link.createToken / item.exchangePublicToken / item.get / item.remove
              3. AES-256-GCM with PLAID_TOKEN_KEY, bound to userId + itemId
              4. Postgres: finance.items / accounts / balance_snapshots (FinanceStoreService)
```

Convex only holds users and their grants. Nothing in finance's tables is reachable from a browser:
finance-web renders what the service returns, in server components.

| route                            |                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /api/overview`              | the user's items (never their tokens) and accounts                                    |
| `GET /api/transactions`          | transactions, newest first, up to 500 a page (`cursor`), with optional filters        |
| `GET /api/spending`              | what was spent in the matching transactions, optionally grouped                       |
| `GET /api/history`               | net worth and each item's value per day, from the balance snapshots                   |
| `POST /api/link-token`           | a Link token for `bank` or `investments` (see `link-products.ts`)                     |
| `POST /api/items`                | exchanges Link's public token and saves the item; removes it at Plaid if saving fails |
| `POST /api/items/:id/link-token` | a Link token in update mode (reconnect, or `accountSelection` to change accounts)     |
| `POST /api/items/:id/update`     | after update mode succeeds: reloads the item from Plaid, then syncs it                |
| `DELETE /api/items/:id`          | `item.remove` at Plaid (stops billing), then deletes the item and its data            |
| `POST /api/sync`                 | refreshes the user's accounts, balances and transactions                              |
| `POST /api/webhooks/plaid`       | Plaid's webhooks (no Convex token; signature checked instead), see below              |

**API_TOKEN:** the overview, transactions and spending routes also take `Authorization: Bearer
<API_TOKEN>` with the user's id in `x-acting-user-id`, which is how
[mcp-service](../../../platform/mcp/service/README.md) reads them for the
[finance tools](../mcp/src/lib/finance-toolset.ts). The token can read any user's data, and Convex
isn't asked about grants, so revoking someone's `finance` grant doesn't stop it: remove them from
mcp-service's `FINANCE_USERS` too. It can't link, sync or remove anything. Unset, it's off.

**Spending:** money out less refunds, leaving out what only moved between accounts: transfers, credit
card payments (the card's purchases count instead) and income. What was left out comes back as
`notCounted`. The rules are in [spending.ts](src/modules/store/spending.ts).

**Balances:** `SyncService` copies `accounts.get` into `finance.accounts`, plus one
`finance.balance_snapshots` row per account per UTC day, since Plaid keeps no balance history. It
runs right after linking, when a Plaid webhook says an item has new data, and on the web app's
Refresh button.
`accounts.get` returns cached balances for free; `accounts.getBalance` is real-time but billed per
call, so it isn't used. A Plaid error on sync sets the item's status (`login_required` for
`ITEM_LOGIN_REQUIRED`, otherwise `error`), and the next good sync clears it.

**Transactions:** for items with the `transactions` product, the same sync pages through
`transactions.sync` from the item's stored cursor and saves added, modified and removed
transactions with the new cursor, in one database transaction with the balances. The first sync
gets up to 730 days (requested at link time). Plaid takes a few minutes to pull them after linking;
until then the cursor stays put, and a webhook says when they're ready. A failure there only skips
this round's transactions, unless the login broke, and leaves the item's `transactions_synced_at`
behind, which the spending route's `coverage` reports.

**Webhooks:** items are linked with `PLAID_WEBHOOK_URL`, and at startup any item with a different
webhook is moved to it (`item.webhook.update`, retried with backoff while Plaid or the database
can't be reached), so Plaid says when to sync instead of being polled
([plaid-webhooks.service.ts](src/modules/webhooks/plaid-webhooks.service.ts)):

- `TRANSACTIONS: SYNC_UPDATES_AVAILABLE` and `HOLDINGS: DEFAULT_UPDATE` sync the item. Plaid
  refreshes balances when it refreshes transactions or holdings.
- `ITEM` webhooks about the login or consent (`ERROR`, `LOGIN_REPAIRED`, `PENDING_EXPIRATION`, ...)
  reload the item from Plaid, like `POST /api/items/:id/update`, then sync it.
- Anything else is ignored.

Each webhook's `Plaid-Verification` header is an ES256 JWT over the SHA-256 of the raw body, signed
with a key from `webhook_verification_key/get` and at most 5 minutes old; anything else gets a 401
([plaid-webhook-verification.ts](src/modules/webhooks/plaid-webhook-verification.ts)). The response
goes out before the sync runs, since Plaid only waits 10 seconds. Nothing polls, so an item whose
webhook was missed stays as it is until its next webhook or a Refresh. That sync picks up every
transaction since the cursor, and the balance history carries the last balance over the gap.

**History:** `GET /api/history` turns the daily snapshots into net worth and per-item series
([history.ts](src/modules/store/history.ts)). Days without a sync carry the last balance forward
for accounts that still exist; a closed account stops at its last snapshot.

The contract is in [finance-contracts](../contracts/src/lib/root.ts). The schema is in
[finance-db-schema](../db-schema/src/schema.ts); change it and generate a
migration as described in [postgres-utils](../../../platform/postgres/utils/README.md). Removing an
item cascades to its accounts and snapshots.

Ciphertexts look like `v1:<iv>:<tag>:<ciphertext>` (base64url). The AAD is
`finance-item:<userId>:<itemId>`, so a ciphertext moved onto another row won't decrypt.
`nx test finance-service` covers this and the webhook signature checks.

## Setup

1. Environment (see [.env.example](.env.example)): `UNIVERSE_DB_CONNECTION_STRING`,
   `PLAID_CLIENT_ID`, `PLAID_CLIENT_SECRET`, `PLAID_ENV`, and `PLAID_TOKEN_KEY`
   (`openssl rand -base64 32`, a different one per environment). Losing or changing the key makes
   every stored token unreadable, and every item has to be linked again. Keep it out of database
   backups, which hold the ciphertexts. `PLAID_WEBHOOK_URL` is where Plaid can reach
   `POST /api/webhooks/plaid`; without it, items only refresh on Refresh.
2. Postgres: `nx migrate:run postgres-utils`.
3. Convex Auth on the Convex deployment: see [@libs/web-auth](../../../libs/web/auth/README.md),
   then grant yourself `finance` in admin-web.
4. `nx setup environment` (adds `CONVEX_URL` and `CONVEX_SITE_URL`), then `nx serve finance-service`
   (port 3013).

In development (`ENVIRONMENT=development`) it also registers with
[webhooks-gateway-service](../../../platform/webhooks-gateway/service/README.md), so webhooks sent to
`/webhooks/finance-service/<endpoint>` are forwarded to `<SERVICE_BASE_URL>/<endpoint>`. That needs
`WEBHOOKS_GATEWAY_SERVICE_URL` and `WEBHOOKS_GATEWAY_SERVICE_AUTH_TOKEN` (the
`platform/webhooks-gateway/client` secrets path), and `SERVICE_BASE_URL`: where the gateway can reach this machine. Production doesn't register.
For Plaid's webhooks to reach a dev instance, its `PLAID_WEBHOOK_URL` is the gateway's
`/webhooks/finance-service/api/webhooks/plaid`. In the sandbox, `sandbox.item.fireWebhook` sends
one on demand.

## Fake data

`nx seed finance-service` fills a local database with a year of made-up connections, balances and
transactions (see [seed.ts](src/dev/seed.ts) for the options). It only writes to a database on
localhost, replaces its own data when run again, and `--args="--clear"` removes it. The fake
connections can't sync, so Refresh lists them as failing.

## Not built yet

- Investment transactions and holdings, and liability details (APRs, due dates).
- Linking on mobile web: OAuth institutions need a registered `redirect_uri` and a page that reopens
  Link with `receivedRedirectUri`.
