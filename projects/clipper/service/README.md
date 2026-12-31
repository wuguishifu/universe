# clipper-service

Finds the part of a gameplay clip (1-2 minutes) worth posting. Each clip goes to Gemini, which
returns where the moment is (start and end, in seconds), a title, a category, a confidence and its
reasoning. Clips come in through the **pipeline**: a recorder uploads the original and gets the
moments back, cut. Each original is analyzed once, by the pipeline or by auto detect, unless that
failed or was cancelled (see Originals). Each clip job belongs to a **run**, which holds the options it was analyzed with.

## The pipeline

```plaintext
client (e.g. clipper-desktop)
  1. POST /api/clips (CRC64-NVME, size, duration, path) ─► the clip's ID, its parts (16 MiB each),
     and a multipart upload of s3://clipper/raw/<clipId>.mp4 started unless it's already there
  2. GET /api/clips/:clipId/parts ─► the parts S3 already has (after a restart)
     POST /api/clips/:clipId/parts (part numbers + each part's CRC64-NVME) ─► URLs to PUT them to
     POST /api/clips/:clipId/thumbnail (its size) ─► a URL to PUT a JPEG frame of the original to
     Optionally, before the parts, the clip's proxy (see "Recorders' proxies"):
     GET /api/clips/:clipId/proxy ─► the spec to make it to
     POST /api/clips/:clipId/proxy (its size, the spec's version) ─► a URL to PUT it to
     POST /api/clips/:clipId/proxy/complete ─► it's checked, and its analysis starts
     POST /api/clips/:clipId/complete ─► S3 puts the parts together, checked against the CRC64-NVME,
     and the thumbnail is recorded if it's there
  3. POST /api/clips/:clipId/process ─► the clip's clip job, or its first, in the latest 'auto' run
     if it has PIPELINE_OPTIONS and PROMPT_VERSION, else a new one; then two pipes
     (flows whose jobs run in turn). Analysis:

     1. ffmpeg-worker: proxy    original ─► proxies/<clipId>.mp4
     2. analyze (clipper)       as for a run; saves the moments it found
     3. analyzed (clipper)      always runs: ends the clip if nothing was found or it failed,
                                otherwise queues the cut, or waits for the original

     Then, once there are moments and the original is uploaded (whichever comes last, `analyzed`
     or `process`, queues it), the cut:

     1. ffmpeg-worker: cut      the saved moments out of the original
     2. finalize (clipper)      saves the cuts and the clip's stage; always runs

  4. GET /api/clips/:clipId, or poll GET /api/clips/recent, for the stage and cuts
```

- Every route here takes `API_TOKEN` or a signed-in user's Convex Auth JWT (with a `clipper`
  grant, checked on every request). A user only sees their own clips (404 for anyone else's); the
  token sees every clip, but can't make one, since every clip has an owner. `GET /api/clips/recent`
  gives a user their latest clips, in the same shape as `GET /api/clips/:clipId`.
- Creating a clip for a file the user already has (the same CRC64-NVME and size) returns that
  clip, and its upload, so a retried or resumed upload doesn't make another.
- The client only PUTs parts. clipper-service starts and completes the multipart upload, keeping
  S3's upload ID on the clip (`upload_id`), and S3's list of parts is the truth about what's
  uploaded. Each part's URL is signed for the public endpoint (`S3_PUBLIC_ENDPOINT`), the part's
  size and its CRC64-NVME, so S3 refuses a part that doesn't match; completing checks the whole
  file's against the clip's (422, and the upload is discarded, if they differ). `abort` discards
  an upload.
- `process` answers 409 if the original isn't uploaded (or doesn't match the clip's size and
  checksum) or was cut by hand, and, with AI clips on, 422 if it's too long to proxy, before
  anything is saved.
- Users choose whether their uploads go through the pipeline (Settings: `aiClips`, off by
  default). With it off, `process` answers 200 `{ status: 'ai_disabled' }` once the original is
  uploaded and matches, and saves nothing: the original stays `ready` in the user's originals, to
  cut by hand. It answers the same for one its owner auto detected before it was ever sent.
  Otherwise it's 202 `{ status: 'processing', stage, ... }`; one sent before gets the stage it's at,
  even a failed one.
- A clip's status has `original`, where its original is for the editor (see Originals).

- The clip's `pipeline.stage` goes `proxying` → `analyzing` → (`awaiting_original` →) `cutting` →
  `ready`, `nothing_found`, `failed` (with `failedAt`, the stage it failed in) or `cancelled`.
  `analyzed` ends it when there's nothing to cut, and finalize when there is; every step is set to
  let the next one run whatever failed, so one of them always does. Moments wait in
  `awaiting_original` only if analysis finishes before the original is uploaded, and for 7 days at
  most: then the clip ends `failed`. The two meet under the clip's row lock, so the cut is queued
  once.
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
- Each cut is a `cuts` row, whose ID is the cut's (`cutId`) and its share page's. It starts
  private, or public if the owner's settings say so.
- Every job in the flows has the clip job's ID (the ffmpeg ones with `-proxy` and `-cut`), so
  retrying `process` doesn't queue it twice. A clip keeps its first clip job, so it's never sent
  through again; changing `PIPELINE_OPTIONS` ([pipeline.service.ts](src/modules/pipeline/pipeline.service.ts))
  or `PROMPT_VERSION` starts a new auto run for the clips sent from then on.
- Needs the [ffmpeg worker](../../../platform/ffmpeg/worker) on the same Redis, with VideoToolbox.

### Recorders' proxies

A recorder (clipper-desktop) can make the clip's proxy itself and upload it before the original,
so the worker doesn't download the whole original to make one, and Gemini looks at the clip while
the original uploads.

- `GET /proxy` gives the spec: `PRESETS.proxy` with the video bitrate for the clip's length, and
  `PROXY_SPEC_VERSION`. A clip too long for a proxy is 422, as `process` would be.
- The recorder PUTs it to `proxies/<clipId>.upload.mp4`, never the clip's proxy: only what passes
  is copied to `proxies/<clipId>.desktop.mp4` (conditioned on the upload's ETag, so one uploaded
  again during its check isn't trusted on the old check), so what analysis reads is never
  something a recorder can still overwrite, nor what the ffmpeg step writes
  (`proxies/<clipId>.mp4`). An upload is deleted once it's decided on, passed or refused (or refused unchecked); one uploaded again
  during its check is left for the next `complete`.
- `POST /proxy/complete` downloads it and checks it with ffprobe (`proxy-checks.ts`): an MP4 within
  the size limit, one H.264 video stream within the spec's size and frame rate, at most one mono
  AAC stream, starting at 0s and within half a second of the clip's length. If it passes, the clip
  is marked `proxy_source = 'desktop'` and, with AI clips on, gets its clip job now: its analysis
  flow is the pipeline's without the ffmpeg step (`proxyUploaded` on the analyze job). Then
  `process`, once the original is uploaded, sends the same flow (a no-op) and the two meet as
  above. If it fails, it's 422 with why, and `process` makes the proxy with
  ffmpeg as before (`proxy_source = 'ffmpeg'`). Retrying a completed one is safe.
- A proxy isn't taken for a clip that's already been through the pipeline, been cut by hand, or for
  a spec version that isn't the current one. Bump `PROXY_SPEC_VERSION` when the spec changes in a
  way older recorders' proxies wouldn't meet.
- `process` ffprobes the original of a clip with a recorder's proxy and reports
  (`clipper_proxy-original-mismatch`) if its length isn't the one the recorder gave.
- ffprobe is looked for next to `FFMPEG_PATH` (its name with `ffmpeg` swapped for `ffprobe`), or at
  `FFPROBE_PATH`, which a name without `ffmpeg` in it needs. Without it, every recorder's
  proxy is refused, and clips go through the ffmpeg step.

## Descriptions

What cuts are searched by, besides their titles: a few sentences on what happens in each, written
by Gemini ([describe-prompt.ts](src/modules/descriptions/describe-prompt.ts)).

```plaintext
a new cut, nx describe-cuts, or an edit to its title or description (which only embeds again)
  1. describeCut (clipper)          a small copy of the cut ─► Gemini ─► cut_descriptions
  2. embeddings-worker: embed       the cut's game, title and description
     storeCutEmbedding (clipper)    saves the vector to cut_embeddings, per model
```

- Every new cut is described once it's saved, whether the pipeline or its owner made it, ahead of
  any backfill. A cut never waits for its description or fails with it.
- `describe-cuts` queues the cuts without a current description: older ones, failed ones, and every
  one after a new `DESCRIPTION_VERSION` (they keep the old description until then). `--limit`
  spreads over every game, and over cuts made by hand, so a small run is a fair sample.
- What each call cost is kept in `cut_description_charges`, even after the cut is deleted, and
  counts toward `CLIPPER_DAILY_SPEND_LIMIT_USD`. Over it, cuts wait for tomorrow, as clips do.
- A failure is saved on the row, and `describe-cuts` queues it again.
- Only a cut's owner gets its description, since it can quote voice chat. They can rewrite it, and
  one they've written (`edited_at`) is never replaced.
- `try-search` prints the nearest cuts to a search and how far each is, to judge the descriptions by.

## Runs

```plaintext
the pipeline (process), or auto detect (see Originals)
  │
  ▼  a clip job per clip
     BullMQ "analyze" queue (job ID = clip job ID)
  │
  ▼  clipper-service: AnalyzeClipProcessor (6 at once)
     1. start: skip if the run was cancelled; wait for tomorrow if today's spend is over
        CLIPPER_DAILY_SPEND_LIMIT_USD; otherwise an attempt, with the clip and the run's options
     2. download the clip's proxy; ffmpeg cuts it to the last `tailSeconds` and/or to audio only
     3. Gemini (inline, structured output); an invalid answer is asked for once more
     4. complete: the outcome and its segments, and the attempt's tokens and cost
  │
  ▼  GET /api/runs/:runId and /api/runs/:runId/clip-jobs; POST /api/runs/:runId/cancel stops one
```

- **Postgres** holds the current state, in the `clipper` schema
  ([@projects/clipper-db-schema](../db-schema/src/schema.ts)): clips (with their checksum, objects
  and pipeline), runs (options), clip jobs (state, outcome), the segments each found, and every
  attempt with its tokens and cost. A run's status, counts and spend, and the daily spend, are
  added up from its clip jobs and their attempts. Users stay in Convex, so `user_id` is a Convex
  user ID.
- A clip job left processing for 30 minutes has lost its worker: every 5 minutes, those are failed
  so their runs can finish.
- **Analytics** (`clipper_job-completed`, `clipper_job-failed`, `clipper_run-created`,
  `clipper_run-finished`, `clipper_spend_cap-hit`, `clipper_pipeline-finished`) keep the history
  for comparing cost and results over time. The editor sends `clipper_edit-started`,
  `clipper_edit-finished`, `clipper_detect-started`, `clipper_detect-finished` and
  `clipper_original-deleted`.
- A run's options are stored with every default filled in, plus the prompt version
  (`PROMPT_VERSION` in [prompt.ts](src/modules/analysis/prompt.ts)), so runs can be compared.
- Each clip is in a run once; adding it again is a no-op, so requests are safe to retry.
- Errors that won't get better (a missing proxy, an unreadable file, a blocked or twice-invalid
  answer) fail the clip job right away. Others (rate limits, outages) retry 5 times with backoff.

## Cuts

```plaintext
clipper-web (as the signed-in user, or anonymous on share pages)
  GET  /api/library?game&category&order&page  ─► a page of the user's cuts (48), and
                                                 the total (?isNew=true: only those not kept yet)
  GET  /api/library?q&game&category           ─► the 15 cuts that best match a search
  GET  /api/library/filters?game&category     ─► each game and category, counted within the other
  GET  /api/users/:userId                     ─► another user's display name (any signed-in user)
  GET  /api/users/:userId/cuts?…              ─► the same as /api/library, of the user's public cuts
  GET  /api/users/:userId/cuts/filters?…      ─► the same as /api/library/filters, of their public cuts
  GET  /api/cuts/:cutId                       ─► a share page: public cuts for anyone, private ones
                                                 for their owner (404 to anyone else)
  PATCH /api/cuts/:cutId                      ─► the owner renames it, rewrites its description, or
                                                 makes it public or private
  POST /api/cuts/:cutId/keep                  ─► the owner keeps it (see Keeping and backups)
  DELETE /api/cuts/:cutId                     ─► the owner deletes it for good, with its files and
                                                 backup (its segment and costs stay)
  GET  /api/cuts/:cutId/media/:file           ─► a public cut's video, embed or thumbnail, signed
media-embed-service (API_TOKEN)
  GET  /api/cuts/:cutId/embed-object          ─► where a public cut's embed is stored
```

- The library is one query over cuts joined to their clips (owner, game, recording time) and
  segments (category), so filtering and sorting on anything they hold is a `WHERE` and an
  `ORDER BY`. A user's public cuts are the same query with `visibility = 'public'` added, so other
  users can filter and sort them as the owner does their library. They're only the public ones even
  to their owner, and a user ID that isn't anyone's looks like a user with none.
- Another user's public cuts are searched by title alone. Descriptions are private, and which cuts a
  search finds, their order and how well they match would each give away what one says.
- A search (`q`) of the library ranks the cuts three ways and fuses the rankings (reciprocal rank fusion,
  [search.ts](src/modules/cuts/search.ts)): with it in their title as typed, even inside a word; by
  its words in titles and descriptions (Postgres full-text search); and by meaning, the cuts whose
  vectors are nearest the search's. There's no cutoff: a right match can be further away than
  another search's wrong one, so the last results can be a stretch. Each is marked a `strong`, `good`
  or `possible` match instead. If the search can't be embedded (the embeddings worker is slow or
  down), it goes on without the last.
- Media URLs are presigned GETs against `S3_PUBLIC_ENDPOINT`, signed as of the start of a 6-hour
  window and valid for two, so an object has one URL all through a window and browsers and link
  previews cache it ([media-signer.service.ts](src/modules/common/media-signer.service.ts)).
- Share pages show who made the cut by the name they chose, which Convex has (`users.displayName`).
- A share page tells the cut's owner, and nobody else, about the `original` it was cut from while
  that's still uploaded: its ID, its status and how many other AI cuts it has, to open or delete it
  from there.
- Deleting a cut removes its files from S3 first, then its rows, so a delete that fails partway
  leaves a cut that can be deleted again. Its segment stays, so a clip job's costs still add up.

### Keeping and backups

The AI is sometimes wrong, so its cuts are only backed up once they're kept (`kept_at`, `kept_by`):

- `editor`: made by hand, so kept from the start.
- `owner`: its owner kept it.
- `edit`: its owner renamed it, described it, or made it public.
- `auto`: nobody kept or deleted it for `AUTO_KEEP_DAYS` ([library.ts](../contracts/src/lib/library.ts)).
  An hourly job keeps those ([keep.service.ts](src/modules/keep/keep.service.ts)).

Until then it's new: `isNew` in its owner's library, with `autoKeepAt` on its share page. Nobody else
is told. A kept cut can still be deleted.

```plaintext
a cut is kept                         a cut with a backup is deleted
  1. backups-worker: backup             1. backups-worker: delete
  2. recordCutBackup (clipper)          2. recordBackupDelete (clipper)
```

- Only the video is copied, to `CLIPPER_BACKUP_BUCKET` at its own key. Its thumbnail and embed can be
  made from it again. The [backups worker](../../../platform/backups/worker) needs that bucket in both
  `BACKUP_BUCKETS` and `BACKUP_DELETE_BUCKETS`.
- `cut_backups` has where each copy is, or why there isn't one. A row outlives its cut, so a cut
  deleted while it's being backed up has its copy deleted once that's done.
- The hourly job also queues what's missing: kept cuts with no backup and deleted cuts with one,
  whose job was never queued or was lost, or failed over a day ago. That includes cuts from before
  backups, so there's no backfill. It queues 100 at a time, but one until a first has worked, and
  after a failure it waits 6 hours and tries one: backups-worker sends a notification for each
  failure, and a wrong bucket or permission would fail them all. Deletes are held back the same way,
  apart from backups.
- `backup-cuts` backs up everything that's missing without waiting for the hourly job, as after a
  first deploy. It keeps a few queued at a time, so other apps' backups don't wait behind them all,
  and stops once some fail. Stopping it is fine: what's queued finishes, and running it again
  carries on.
- **Analytics:** `clipper_cut-created`, `clipper_cut-kept` and `clipper_cut-deleted` have the cut's
  source (`ai` or `editor`), age, model, prompt version, confidence, category, and what kept it.
  Work out rates over the `cutId`s with a `clipper_cut-created`: a cut from before these events has
  none, and wasn't its owner's to decide on in time.

## Settings

Each user's settings are a `settings` row; a user without one has `DEFAULT_CLIPPER_SETTINGS`
([settings.ts](../contracts/src/lib/settings.ts)).

```plaintext
clipper-web or clipper-desktop (as the signed-in user)
  GET   /api/settings   ─► aiClips, defaultCutVisibility
  PATCH /api/settings   ─► changes some of them, and returns all of them
```

- `aiClips` (off): whether `process` sends uploads through the pipeline (see The pipeline).
- `defaultCutVisibility` (private): what new cuts start as, from the pipeline or the editor.

Each applies from then on: turning one off leaves what it already made.

## Games

`GET /api/games` is the list of games recorders detect ([clipper-games](../games)), built into
the image. It's public, since recorders fetch it before anyone signs in. It's gzipped for clients
that take it, with an `ETag` for `If-None-Match` (304), and 503 when the build couldn't fetch the
list.

## Originals

The owner's originals, and an editor that cuts one by hand, once. Once the cut is uploaded, the
original, its proxy and its thumbnail are deleted; the clip and its cuts stay.

```plaintext
clipper-web or clipper-desktop (as the signed-in user)
  GET    /api/originals?game&page        ─► a page of the originals still uploaded (48), newest first
  GET    /api/originals/games            ─► the games they're of
  GET    /api/originals/:clipId          ─► one, with its cut by hand and the pipeline's cuts in it,
                                            and which of those were kept
  GET    /api/originals/:clipId/url      ─► a URL to play it from (?download=true: to save it)
  POST   /api/originals/:clipId/edit     ─► cut it (start, end, title, category, visibility), then
                                            a pipe:

         1. ffmpeg-worker: cut     original ─► the cut, its embed and its thumbnail, no padding
         2. finalizeEdit (clipper) checks each file is in S3 at its uploaded size, saves the cut,
                                   then deletes the original

  POST   /api/originals/:clipId/detect   ─► ask where its moments are, without cutting, as a pipe:

         1. ffmpeg-worker: proxy   original ─► proxies/<clipId>.mp4 (skipped if its recorded proxy is still there)
         2. analyze (clipper)      as for a run; saves the moments as the clip job's segments
         3. finalizeDetect         ends the detect failed if analyze didn't end it

  DELETE /api/originals/:clipId          ─► delete the original without cutting it
```

- An original's `status` is `processing` while the pipeline has it (it can't be cut or deleted
  then), `detecting` while auto detect looks at it (likewise), `ready`, `cutting` while its cut is
  made, or `deleted`. `GET /api/clips/:clipId`'s `original` says `processing` for `detecting`,
  for desktop apps that don't know it.
- Auto detect is a clip job in a `detect` run of its own, analyzed with `PIPELINE_OPTIONS` and
  `PROMPT_VERSION`, so the daily spend cap and run costs count it; it runs whether or not the
  owner has AI clips on. The clip's `detect_clip_job_id` is the latest. `GET /api/originals/:clipId`
  returns its `detect`: its state and, once done, its segments as `suggestions` (or why it found
  nothing). They're hints for the editor: nothing is cut. Asking again while it looks, or once it's
  done, finds it; after it failed, it starts a new run. One the pipeline has been over is refused
  (409), whatever that found, unless it failed or was cancelled; `canAutoDetect` on an original says
  whether it can be asked for. One too long to proxy is refused too, before anything is saved.
  Every job in its flow has the clip job's ID (the proxy's with `-proxy`).
- Each edit is a clip job in an `edit` run of its own, with one segment (the cut, `confidence` 1),
  so its cut joins the library like any other. The run's `options` hold what the segment can't
  (`visibility`). Its clip job stays `queued` until the
  cut is saved, so the sweeper that fails clip jobs left processing never takes one waiting on a
  busy ffmpeg worker for lost.
- Each try is an attempt (`clip_job_attempts`, with no cost), and its jobs' IDs end with it. A
  failed edit keeps the original; asking for the cut again, with the same range or another,
  starts a new attempt. While it's being cut, asking again finds it.
- Deleting an original without a cut first sets `raw_deleted_at` under the same locks an edit
  takes, so no cut starts on it while its files go. If deleting them fails, the claim is given
  back, so the original is listed again to be deleted again. Asking again once it's deleted does
  nothing.
- If deleting the original fails after the cut is saved, finalizeEdit is retried for just that;
  past its retries the original stays listed, and can be deleted on its own.
- The original's URL lasts 6 hours, long enough to play it all through an edit. Downloads are
  named by game and recording time.
- The recorder uploads a frame of the original to `raw/<clipId>.jpg`. The list shows it, or for
  originals without one, their first AI cut's thumbnail. `thumbnail-originals` makes them for
  originals uploaded before that, with ffmpeg where it's run.
- An original uploaded again after it was deleted is back, and can be cut again.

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
   [.env.example](.env.example). The `clipper` schema comes from `nx migrate:run postgres-utils`.
   Users need a `clipper` grant (admin-web) to use the pipeline routes.
2. An S3 bucket `clipper` (or `CLIPPER_S3_BUCKET`) the service and the ffmpeg worker can read and
   write.
3. ffmpeg with libx264 and aac at `FFMPEG_PATH`, checked on startup.
4. The [embeddings worker](../../../platform/embeddings/worker) (text role) on the same Redis, for
   search. `CLIPPER_EMBEDDING_MODEL` has to match its `EMBEDDING_MODEL`.
5. The games list: the build fetches it (`nx fetch clipper-games`, see
   [tools/build-assets](../../../tools/build-assets)) and goes on without it if it can't.

```sh
pnpm nx serve clipper-service
pnpm nx test clipper-service     # the ffmpeg requests, the games list, the editor's rules
pnpm nx test clipper-contracts
pnpm nx generate-schemas clipper-contracts   # after changing what the desktop app sends or reads
pnpm nx import-convex clipper-service --args="<export dir>"   # once: a Convex export's clipper tables
pnpm nx describe-cuts clipper-service --args="--limit=250 --dry-run"   # what it would describe
pnpm nx backup-cuts clipper-service --args="--dry-run"   # count the kept cuts with no backup; without
                                                         # --dry-run, back them all up now
pnpm nx try-search clipper-service --args="--user=<id> 'last one alive'"   # the nearest cuts
pnpm nx thumbnail-originals clipper-service --args="--dry-run"   # list originals without a thumbnail;
                                                                 # --limit=<n>, --no-hwaccel; without
                                                                 # --dry-run, make them
```
