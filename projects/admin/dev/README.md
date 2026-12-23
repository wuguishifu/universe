# admin-dev

The admin [stack](../../../libs/stack): admin-web on a fresh Convex. Ctrl-C stops everything and
deletes its data.

## What's in it

- **Accounts:** an admin, who signs in with the password printed once the stack is up, and Alice,
  Bob and Charlie, each with different apps. Dana and Erin are invited but have no account yet.
  Frank and Alice are asking for Clipper, and Grace and two dozen strangers were declined.
  See [`stack.ts`](src/stack.ts).
- **admin-web:** `next dev`, at the address the summary prints.

## Commands

```sh
nx up admin-dev
nx down admin-dev   # from another terminal, or after a crash
```
