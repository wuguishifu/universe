# jankbot-stitcher

Makes jankbot's audio files:

- **Compilations**: every time someone said a tracked phrase during a voice session, as one file per phrase.
- **Clips**: the last few seconds of a voice channel, for `/clip`.

## Compilations

```plaintext
gateway: VoiceSessionService
  a session ends (/leave, kicked, idle timeout, /join elsewhere, nobody left after a restart)
  │
  ▼  BullMQ "stitch-sessions" queue (sessionId, delayed 30s, job ID = sessionId)
stitcher: StitchSessionProcessor
  1. waits while any of the session's utterances are still in core's queues or being transcribed
     (re-checks every minute, up to STITCH_MAX_WAIT_MS after the session ended)
  2. reads the session's rows from jankbot.recordings (written by core's TranscribedUtteranceProcessor)
  3. per phrase, in the order it was said, a few recordings ahead:
     a. reads just the part of the utterance's WAV around its clips (an S3 ranged read of
        utterances/<session start>-<sessionId>/<utterance start>-<utteranceId>.wav, uploaded by core; falls back to
        the older utterances/<utteranceId>.wav)
     b. snaps each clip's edges to the speech around it, merges overlaps, evens out the loudness and fades the
        edges (audio.ts, in JS)
     c. appends it to a PCM file on disk, with a short gap between clips
  4. encodes that file with ffmpeg to Ogg Opus, and streams it to
     compilations/<session start>-<sessionId>/<phrase>.ogg in the same bucket
```

Times in S3 keys are UTC to the second, like `2026-10-13T21-04-05Z`, so sessions and utterances list in order. A
session the gateway stored before it recorded start times has its utterances at the older utterances/<utteranceId>.wav,
and its compilations under the time it ended.

- Clips come from whisper's word timings, so they're just the phrase. Recordings from before the transcription worker
  emitted words have segment timings instead, which are often the whole utterance.
- Utterances missing from S3 (a failed upload in core, or expired by the bucket's lifecycle rule) are skipped. A
  retried job redoes the whole session and overwrites the same files.
- Memory doesn't grow with the session: only a few recordings' audio (each at most an utterance, ~1MB) is held at
  once, and compilations are built on disk. A 6,000-recording test session peaked at ~200MB RSS; disk needs about
  115MB per hour of compiled audio, while that phrase is being encoded.
- Compilations only go to S3 for now; nothing posts them anywhere.

## Clips

```plaintext
gateway: ClipService
  │
  ▼  BullMQ "clips" queue (each speaker's raw Opus packets, with when each arrived)
stitcher: ClipProcessor
  1. decodes each speaker's packets and lays them on one timeline: back to back while they're speaking, so network
     jitter isn't heard, and at the time they arrived after a pause (mix.ts)
  2. encodes the mix with ffmpeg to Ogg Opus, and uploads it to clips/<end time>-<interactionId>.ogg in the same bucket
  │
  ▼  BullMQ "deliver-clips" queue
core: DeliverClipProcessor posts it
```

- Clips are 48kHz stereo, straight from Discord's audio, where compilations are cut from core's 16kHz mono uploads.
- Silence before the first sound and after the last is trimmed, so a clip can be shorter than what was asked for.
- They're mixed in memory, about 50MB for the longest clip, one at a time.

## Running it

- ffmpeg isn't in the image; set `FFMPEG_PATH`. It must include libopus; the stitcher checks on startup and won't
  start otherwise.
- The HTTP server only serves `/api/health` and `/api/version`.

## Local development

1. `nx setup environment` writes `.env.local` (see `.env.example`).
2. ffmpeg on your `PATH` (or set `FFMPEG_PATH`), with libopus.
3. `pnpm nx serve jankbot-stitcher`, on the same `REDIS_URL` as jankbot-gateway and jankbot-core.
