# jankbot-dev

The jankbot [stack](../../../libs/stack): jankbot-core, one primary jankbot-gateway (the voice bot
`Dev`), jankbot-stitcher and the transcription worker, with Convex for the tracked phrases and
their counts, on a fresh Postgres (migrated), Redis, Garage and Convex. Ctrl-C stops everything and
deletes its data.

## What's in it

- **The bot:** set `STACK_JANKBOT_DISCORD_TOKEN` in the root `.env` to the token of a bot of your
  own, in a server you can test in. Not a deployed bot's: two connections with one token both
  answer. The stack won't start without it.
- **Servers:** set `STACK_JANKBOT_DEV_GUILD_IDS` (comma-separated) to register the slash commands
  there right away, and the seed tracks a couple of phrases in each (`PHRASES` in
  [`stack.ts`](src/stack.ts)). Without it, commands are registered globally, which takes up to an
  hour.
- `/join` calls the bot into your voice channel; what's said is transcribed locally with whisper.

## Requirements

ffmpeg and whisper (`tools/scripts/transcription/setup-whisper.sh base.en`).

## Commands

```sh
nx up jankbot-dev
nx down jankbot-dev   # from another terminal, or after a crash
```
