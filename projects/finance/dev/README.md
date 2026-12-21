# finance-dev

The finance [stack](../../../libs/stack): finance-service, finance-web, webhooks-gateway-service
(which finance-service registers with in development) and Convex for sign-in, on a fresh Postgres
(migrated), Redis and Convex. Ctrl-C stops everything and deletes its data.

## What's in it

- **Accounts:** Alice and Bob, with `finance` grants. They sign in with the passwords printed once
  the stack is up (see [`stack.ts`](src/stack.ts)); no code is needed.
- **Data:** Alice has a year of made-up connections, balances and transactions, from
  finance-service's own seed script ([`seed.ts`](../service/src/dev/seed.ts)). Bob has none, to see
  where a new user starts.
- **Linking** needs Plaid sandbox keys: set `STACK_PLAID_CLIENT_ID` and `STACK_PLAID_CLIENT_SECRET`
  in the root `.env`. The stack always uses Plaid's sandbox. Plaid's webhooks can't reach it, so
  linked items refresh on Refresh.
- **finance-web:** `next dev`, at the address the summary prints.

## Commands

```sh
nx up finance-dev
nx down finance-dev   # from another terminal, or after a crash
```
