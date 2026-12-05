# finance-sandbox

Scratch project for pulling data out of Plaid from the command line. Everything prints to the
console.

## Setup

1. `nx setup environment` writes `.env.local` with `PLAID_CLIENT_ID` and `PLAID_CLIENT_SECRET`.
2. `PLAID_ENV` picks the Plaid environment: `sandbox` (default) or `production`. Plaid issues a
   different secret for each, so `PLAID_CLIENT_SECRET` has to match.

## Scripts

| Command                    | What it does                                                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nx seed finance-sandbox`  | Sandbox only. Creates a bank item and an investments item without the Link UI.                                                                       |
| `nx link finance-sandbox`  | Serves Plaid Link at <http://localhost:8787>. Pick **Bank / credit card** or **Brokerage / 401(k)**, sign in, and the access token is saved.         |
| `nx fetch finance-sandbox` | Fetches accounts, transactions, liabilities, holdings and investment transactions for every linked item. Saves raw JSON to `.data/<env>/snapshots/`. |

`fetch` flags: `--args="--item <name>"` limits the run to matching items, and `--args="--raw"`
dumps the full responses.

Linked items live in `.data/<env>/items.json` (gitignored, owner-only). **In production, those
access tokens are long-lived credentials for real accounts.**

## Link products

`src/link-products.ts` decides what each button asks for:

- **Bank / credit card**: `transactions`, plus `liabilities` where supported.
- **Brokerage / 401(k)**: `investments`.

In production every product is billed per item, and `fetch` only calls the products an item
already has. Calling any other product endpoint would add that product to the item and bill it.
