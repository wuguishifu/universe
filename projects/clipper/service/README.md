# clipper-service

Finds the part of a gameplay clip (1-2 minutes, e.g. from Medal) worth posting. Each clip goes to
Gemini, which returns where the moment is (start and end, in seconds), a title, a category, a
confidence and its reasoning. Trimming is left to the client.

## How it works

```plaintext
client (e.g. tools/scripts/media)
  1. ffmpeg: original ─► proxy (480p, 4fps, mono AAC, same timeline; ~4MB for 2 min)
  2. POST /api/clips/upload-urls ─► PUT the proxy to s3://clipper/proxies/<sha256 of original>.mp4
  3. POST /api/runs (options + up to 500 clips), then POST /api/runs/:id/clips for more
     │
     ▼  clipper-service: RunsService
        api.clipper.runs.create / addClips (convex): a clip job per clip
        BullMQ "analyze" queue (job ID = clip job ID; 'auto' runs go first)
     │
     ▼  clipper-service: AnalyzeClipProcessor (6 at once)
        1. api.clipper.clipJobs.start: skip if the run was cancelled; wait for tomorrow if today's
           spend is over CLIPPER_DAILY_SPEND_LIMIT_USD; otherwise the clip and the run's options
        2. download the proxy; ffmpeg cuts it to the last `tailSeconds` and/or to audio only
        3. Gemini (inline, structured output); an invalid answer is asked for once more
        4. api.clipper.clipJobs.complete: outcome, tokens and cost on the clip job and run
     │
     ▼  client subscribes to api.clipper.runs.get / clipJobs.listByRun (convex) for results
```

- **Convex** holds the current state: clips (by the original's SHA-256), runs (options, counts,
  spend) and clip jobs (outcome, tokens, cost). Every function takes `CLIPPER_CONVEX_SECRET`.
- **Analytics** (`clipper_job-completed`, `clipper_job-failed`, `clipper_run-created`,
  `clipper_run-finished`, `clipper_spend_cap-hit`) keep the history for comparing cost and results
  over time.
- A run's options are stored with every default filled in, plus the prompt version
  (`PROMPT_VERSION` in [prompt.ts](src/modules/analysis/prompt.ts)), so runs can be compared.
  `POST /api/runs/:id/rerun` runs the same clips with other options.
- Each clip is analyzed once per run; adding it again is a no-op, so requests are safe to retry.
- Errors that won't get better (a missing proxy, an unreadable file, a blocked or twice-invalid
  answer) fail the clip job right away. Others (rate limits, outages) retry 5 times with backoff.

## Run options

All optional; see `runOptionsSchema` in [the contracts](../contracts/src/lib/options.ts).

| option            | default            |                                                                      |
| ----------------- | ------------------ | -------------------------------------------------------------------- |
| `model`           | `gemini-3.8-flash` | any model in `MODEL_PRICING`, so cost is always known                |
| `media`           | `video`            | `audio` sends only the soundtrack (game + mic + Discord)             |
| `mediaResolution` | `low`              | video only; ~66 tokens a frame at low, 258 at medium and high        |
| `fps`             | `1`                | video only; up to 4 (the proxy's rate)                               |
| `tailSeconds`     | whole clip         | only the last N seconds; timestamps still come back on the full clip |
| `thinkingLevel`   | `low`              | `minimal` to `high`; thinking tokens are billed as output            |
| `instructions`    | none               | added to the prompt, for tuning what counts as a good moment         |

A 2-minute clip at the defaults is about 12k input tokens and 1-2k output. Audio only is about a
third of that, and `tailSeconds: 45` cuts it by about 60%.

## Setup

1. Environment: see [environment-config.json](environment-config.json) and
   [.env.example](.env.example). `CLIPPER_CONVEX_SECRET` must match the Convex deployment's:
   `nx convex convex-app -- env set CLIPPER_CONVEX_SECRET <value>`.
2. An S3 bucket `clipper` (or `CLIPPER_S3_BUCKET`) the service can read and write.
3. ffmpeg with libx264 and aac at `FFMPEG_PATH`, checked on startup.

## Processing a backlog

[tools/scripts/media](../../../tools/scripts/media) makes proxies from a folder of clips, uploads
them and starts runs.
