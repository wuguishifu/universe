# clipper-dev

The clipper [stack](../../../libs/stack): clipper-service with ffmpeg-worker,
transcription-worker, the text embeddings-worker and analytics-service, clipper-web, Metro for
clipper-mobile, and Convex for sign-in, on a fresh Postgres (migrated), Redis, Garage and Convex. Ctrl-C stops everything and
deletes its data.

## What's in it

- **Accounts:** Alice and Bob, with `clipper` grants. They sign in with the passwords printed once
  the stack is up (see [`seed.ts`](src/seed.ts)); no code is needed.
- **Recordings:** a few each (`RECORDINGS` in [`seed.ts`](src/seed.ts)): ffmpeg's test pattern with
  a line spoken by macOS's `say`, uploaded as clipper-desktop uploads them. All but one each are
  cut by hand around the line, so the library has cuts, transcribed and embedded for search. The
  last is left in the originals, to cut in the editor.
- **AI clips** need a Gemini key: set `STACK_GEMINI_API_KEY` in the root `.env`, and Alice's
  recordings go through the pipeline instead. Without it the service gets a placeholder, and the
  pipeline's analysis and the editor's detect fail.
- **clipper-web:** `next dev`, at the address the summary prints. Its downloads page reads
  GitHub's releases, with `STACK_GITHUB_TOKEN` if it's set.
- **clipper-mobile:** Metro, for a dev build already on the simulator (`nx run-ios clipper-mobile`).
  Its URLs are this machine's loopback address, which a phone can't reach.
- **clipper-service** gets a new `API_TOKEN` on every run, also printed.

Not built yet: clipper-desktop, whose recorder needs Windows.

## Requirements

ffmpeg, whisper (`tools/scripts/transcription/setup-whisper.sh base.en`) and the text embedding
model (`tools/scripts/embeddings/setup-embedder.sh`).

## Commands

```sh
nx up clipper-dev
nx down clipper-dev   # from another terminal, or after a crash
```
