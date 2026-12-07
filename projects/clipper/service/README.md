# clipper-service

Finds the part of a gameplay clip (1-2 minutes) worth posting. Each clip goes to Gemini, which
returns where the moment is (start and end, in seconds), a title, a category, a confidence and its
reasoning. Clips come in through the **pipeline**: a recorder uploads the original and gets the
moments back, cut. Each clip job belongs to a **run**, which holds the options it was analyzed with;
rerunning a run analyzes its clips again with other options, to compare them.

## The pipeline

```plaintext
client (e.g. clipper-desktop)
  1. POST /api/clips (CRC64-NVME, size, duration, path) ─► the clip's ID, its parts (16 MiB each),
     and a multipart upload of s3://clipper/raw/<clipId>.mp4 started unless it's already there
  2. GET /api/clips/:clipId/parts ─► the parts S3 already has (after a restart)
     POST /api/clips/:clipId/parts (part numbers + each part's CRC64-NVME) ─► URLs to PUT them to
     POST /api/clips/:clipId/complete ─► S3 puts the parts together, checked against the CRC64-NVME
  3. POST /api/clips/:clipId/process ─► api.clipper.pipeline.add (convex): a clip job in the
     latest 'auto' run if it has PIPELINE_OPTIONS and PROMPT_VERSION, else a new one; then a pipe
     (a flow whose jobs run in turn):

     1. ffmpeg-worker: proxy    original ─► proxies/<clipId>.mp4
     2. analyze (clipper)       as for a run; returns the cut's request, or a skip
     3. ffmpeg-worker: cut      runs the request analyze returns
     4. finalize (clipper)      saves the cuts (clipperCuts) and the clip's stage; always runs

  4. GET /api/clips/:clipId, or subscribe to clipper/mine:recent (convex), for the stage and cuts
```

- Every route here takes `API_TOKEN` or a signed-in user's Convex Auth JWT (with a `clipper`
  grant, checked on every request). A user only sees their own clips (404 for anyone else's); the
  token sees every clip. `clipper/mine:recent` gives a user their latest clips, in the same shape
  as `GET /api/clips/:clipId`.
- A clip is its Convex document, `_id` its ID. Creating one for a file the user already has (the
  same CRC64-NVME and size) returns that clip, and its upload, so a retried or resumed upload
  doesn't make another.
- The client only PUTs parts. clipper-service starts and completes the multipart upload, keeping
  S3's upload ID on the clip (`upload`), and S3's list of parts is the truth about what's
  uploaded. Each part's URL is signed for the public endpoint (`S3_PUBLIC_ENDPOINT`), the part's
  size and its CRC64-NVME, so S3 refuses a part that doesn't match; completing checks the whole
  file's against the clip's (422, and the upload is discarded, if they differ). `abort` discards
  an upload.
- `process` answers 409 if the original isn't uploaded (or doesn't match the clip's size and
  checksum) and 422 if it's too long to proxy, before anything is saved.

- The clip's `pipeline.stage` goes `proxying` → `analyzing` → `cutting` → `ready`, `nothing_found`,
  `failed` (with `failedAt`, the stage it failed in) or `cancelled`. Finalize is the only job that
  ends it, and every step is set to let the next one run whatever failed, so it always runs.
- The proxy hears only the original's first audio track, since recorders put a mix of every source
  there. Cuts are re-encoded so they start exactly where they should, at the original's resolution
  with every audio track, into `cuts/<clipId>/<runId>/<n>.mp4`, with half a second either side.
  The same ffmpeg command writes a thumbnail, the frame in the middle of the moment, to
  `cuts/<clipId>/<runId>/<n>.jpg`, and an embed to `cuts/<clipId>/<runId>/<n>-embed.mp4`: a 720p
  libx264 copy with only the first audio track, which link previews play because Discord
  struggles to load the full cut. Long cuts get the embed's bitrate capped to keep it about 15 MiB,
  but never below 2 Mbps, so cuts longer than about a minute come out bigger than that.
  The ffmpeg worker needs `libx264` for it. `PRESETS` in
  [pipeline-requests.ts](src/modules/pipeline/pipeline-requests.ts) has the numbers.
- Each cut is a `clipperCuts` row in Convex, whose `_id` is the cut's ID (`cutId`) and its share
  page's. It starts private, or public if the owner's `clipperSettings` say so. When a clip goes
  through again and ends `ready` or `nothing_found`, its earlier cuts are marked superseded rather
  than deleted, so links to them keep working; a clip's status lists only its latest cuts.
- Every job in the flow has the clip job's ID (the ffmpeg ones with `-proxy` and `-cut`), so
  retrying `process` doesn't queue it twice. A clip that's been through with the current options
  isn't sent again; changing `PIPELINE_OPTIONS` ([pipeline.service.ts](src/modules/pipeline/pipeline.service.ts))
  or `PROMPT_VERSION` starts a new auto run, and sends a clip through again.
- Needs the [ffmpeg worker](../../../platform/ffmpeg/worker) on the same Redis, with VideoToolbox.

## Runs

```plaintext
api.clipper.pipeline.add, or POST /api/runs/:runId/rerun (the run's clips, other options)
  │
  ▼  api.clipper.runs.addClips (convex): a clip job per clip
     BullMQ "analyze" queue (job ID = clip job ID; 'auto' runs go first)
  │
  ▼  clipper-service: AnalyzeClipProcessor (6 at once)
     1. api.clipper.clipJobs.start: skip if the run was cancelled; wait for tomorrow if today's
        spend is over CLIPPER_DAILY_SPEND_LIMIT_USD; otherwise the clip and the run's options
     2. download the clip's proxy; ffmpeg cuts it to the last `tailSeconds` and/or to audio only
     3. Gemini (inline, structured output); an invalid answer is asked for once more
     4. api.clipper.clipJobs.complete: outcome, tokens and cost on the clip job and run
  │
  ▼  GET /api/runs/:runId and /api/runs/:runId/clip-jobs, or subscribe to api.clipper.runs.get /
     clipJobs.listByRun (convex); POST /api/runs/:runId/cancel stops one
```

- **Convex** holds the current state: clips (with their checksum, objects and pipeline), runs
  (options, counts, spend) and clip jobs (outcome, tokens, cost). Every function takes
  `CLIPPER_CONVEX_SECRET`.
- **Analytics** (`clipper_job-completed`, `clipper_job-failed`, `clipper_run-created`,
  `clipper_run-finished`, `clipper_spend_cap-hit`, `clipper_pipeline-finished`) keep the history
  for comparing cost and results over time.
- A run's options are stored with every default filled in, plus the prompt version
  (`PROMPT_VERSION` in [prompt.ts](src/modules/analysis/prompt.ts)), so runs can be compared.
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
   `nx convex convex-app -- env set CLIPPER_CONVEX_SECRET <value>`. Users need a `clipper` grant
   (admin-web) to use the pipeline routes.
2. An S3 bucket `clipper` (or `CLIPPER_S3_BUCKET`) the service and the ffmpeg worker can read and
   write.
3. ffmpeg with libx264 and aac at `FFMPEG_PATH`, checked on startup.

```sh
pnpm nx serve clipper-service
pnpm nx test clipper-service     # the pipeline's ffmpeg requests
pnpm nx test clipper-contracts
pnpm nx generate-schemas clipper-contracts   # after changing what the desktop app sends or reads
```
