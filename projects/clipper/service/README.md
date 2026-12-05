# clipper-service

Finds the part of a gameplay clip (1-2 minutes) worth posting. Each clip goes to Gemini, which
returns where the moment is (start and end, in seconds), a title, a category, a confidence and its
reasoning. Clips come in two ways: as a **run**, where the client sends proxies of many clips to
compare options on, and through the **pipeline**, where a recorder uploads the original and gets
the moments back, cut.

## The pipeline

```plaintext
client (e.g. clipper-desktop)
  1. POST /api/clips/raw-upload-url ─► PUT the original to s3://clipper/raw/<sha256>.mp4
  2. POST /api/clips/process ─► api.clipper.pipeline.add (convex): the clip, with a clip job in the
     latest 'auto' run if it has PIPELINE_OPTIONS and PROMPT_VERSION, else a new one; then a pipe
     (a flow whose jobs run in turn):

     1. ffmpeg-worker: proxy    original ─► proxies/<sha256>.mp4
     2. analyze (clipper)       as for a run; returns the cut's request, or a skip
     3. ffmpeg-worker: cut      runs the request analyze returns
     4. finalize (clipper)      saves the outcome to the clip; always runs

  3. GET /api/clips/:sha256 (or api.clipper.pipeline.getClip) for the stage and the cuts
```

- The clip's `pipeline.stage` goes `proxying` → `analyzing` → `cutting` → `ready`, `nothing_found`,
  `failed` (with `failedAt`, the stage it failed in) or `cancelled`. Finalize is the only job that
  ends it, and every step is set to let the next one run whatever failed, so it always runs.
- The proxy hears only the original's first audio track, since recorders put a mix of every source
  there. Cuts are re-encoded so they start exactly where they should, at the original's resolution
  with every audio track, into `cuts/<sha256>/<runId>/<n>.mp4`, with half a second either side.
  `PRESETS` in [pipeline-requests.ts](src/modules/pipeline/pipeline-requests.ts) has the numbers.
- Every job in the flow has the clip job's ID (the ffmpeg ones with `-proxy` and `-cut`), so
  retrying `process` doesn't queue it twice. A clip that's been through with the current options
  isn't sent again; changing `PIPELINE_OPTIONS` ([pipeline.service.ts](src/modules/pipeline/pipeline.service.ts))
  or `PROMPT_VERSION` starts a new auto run, and sends a clip through again.
- Needs the [ffmpeg worker](../../../platform/ffmpeg/worker) on the same Redis, with VideoToolbox.

## Runs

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

- **Convex** holds the current state: clips (by the original's SHA-256, with their pipeline), runs
  (options, counts, spend) and clip jobs (outcome, tokens, cost). Every function takes
  `CLIPPER_CONVEX_SECRET`.
- **Analytics** (`clipper_job-completed`, `clipper_job-failed`, `clipper_run-created`,
  `clipper_run-finished`, `clipper_spend_cap-hit`, `clipper_pipeline-finished`) keep the history
  for comparing cost and results over time.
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
2. An S3 bucket `clipper` (or `CLIPPER_S3_BUCKET`) the service and the ffmpeg worker can read and
   write.
3. ffmpeg with libx264 and aac at `FFMPEG_PATH`, checked on startup.

```sh
pnpm nx serve clipper-service
pnpm nx test clipper-service     # the pipeline's ffmpeg requests
pnpm nx test clipper-contracts
```

## Processing a backlog

[tools/scripts/media](../../../tools/scripts/media) makes proxies from a folder of clips, uploads
them and starts runs.
