# insights-dev

The insights [stack](../../../libs/stack): insights-discord-bot with both embeddings-worker roles,
indexing channels with a Discord bot of your own, and janktm (janktm-service, janktm-web and the
workers its album needs) to search them, with Convex for sign-in, on a fresh Postgres (migrated),
Redis, Garage and Convex. Ctrl-C stops everything and deletes its data, the index included.

## What's in it

- **The bot:** set `STACK_INSIGHTS_DISCORD_TOKEN` in the root `.env` to the token of a bot of your
  own, with the Message Content and Server Members intents, in a server you can test in. Not a
  deployed bot's: two connections with one token both answer. The stack won't start without it.
- **Channels:** set `STACK_INSIGHTS_CHANNEL_IDS` (comma-separated) and the seed whitelists them and
  backfills their history before the stack is up; the bot embeds it and copies its images from
  there. Without it nothing is indexed.
- **Accounts:** Alice, with a `janktm` grant, to search in janktm-web with the password printed once
  the stack is up.

## Requirements

ffmpeg, and both embedding models: `tools/scripts/embeddings/setup-embedder.sh` and
`setup-embedder.sh image`.

## Commands

```sh
nx up insights-dev
nx down insights-dev   # from another terminal, or after a crash
```
