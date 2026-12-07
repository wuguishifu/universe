# clipper

## backfill-cuts

Uploads a run export's cuts, and thumbnails and embeds made from them, for the clipperCuts rows
that `clipper/migrations:cutsFromRun` made for a run from before the pipeline cut anything. Those
rows already point at the keys the pipeline would have used (`cuts/<clipId>/<runId>/<n>.mp4`,
`.jpg` and `-embed.mp4`). Until a row's files are there and its size is saved, its clip doesn't
list it and its share page's media 404s. Until its embed is saved, link previews play the full
cut, which Discord struggles to load. A cut whose files are already backfilled only gets its
embed, so rerunning over an export that's already up makes the embeds.

```sh
# match, probe and make thumbnails and embeds for 20 cuts without uploading or saving, then do those 20
node tools/scripts/clipper/backfill-cuts.mjs --visibility public --limit 20 --dry-run
node tools/scripts/clipper/backfill-cuts.mjs --visibility public --limit 20

# the rest, with every cut it couldn't backfill written out
node tools/scripts/clipper/backfill-cuts.mjs --visibility public --report backfill.json
```

- **The export:** a folder per game of `<title slug>-<last 6 of clip job ID>-<segment n>.mp4`
  files, cut exactly to each moment (no padding). A cut is found by that name. If nothing has
  that name, for example because the cut was renamed since, the script falls back to the only
  file with its clip job and number. A file whose duration isn't its moment's is reported,
  not uploaded.
- **Thumbnails** are made the way clipper-service makes them (see `cutRequest` in
  `projects/clipper/service/src/modules/pipeline/pipeline-requests.ts`): the frame in the middle
  of the moment, at most 1280 wide.
- **Embeds** are made the way clipper-service makes them too (`PRESETS.embed`, copied in
  [lib.mjs](lib.mjs)): 720p libx264 with only the first audio track. Each takes a few seconds,
  most of it decoding the 4K cut, so `--concurrency` mostly sets how many encode at once.
- **What's saved:** each cut's `sizeBytes`, `durationSec`, `width` and `height` once its video and
  thumbnail are both in the store, and its `embed` once that's there
  (`clipper/backfill:setCutFiles`). Only cuts without a size get one and only cuts without an
  embed get one, so the pipeline's own cuts are never touched.
- **Visibility:** `--visibility public` or `private` is what each cut is made when it's saved.
  It's required, because a rerun never goes back to a cut that's done. A cut whose owner has
  already set its visibility (`visibilityVersion` above 0) keeps theirs. A change moves
  `visibilityVersion` on, as the clips site's switch does.
- **Safe to rerun:** an object already in the store at the file's size isn't uploaded again, and
  a rerun only looks at cuts without a size or an embed. Stop it at any time; a rerun picks up
  whatever is left. Videos go up in 16 MiB parts, and each part is retried on its own.

`CLIPS_DIRECTORY` (the export) and `RUN_ID` (the clipperRuns ID its cuts are from), `CONVEX_URL`,
`CLIPPER_CONVEX_SECRET` and `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY` and `S3_FORCE_PATH_STYLE` come from this folder's `.env.local`
(`nx setup environment`). Anything set in the shell overrides it, e.g. to target another
deployment:

```sh
CONVEX_URL=https://<prod>.convex.cloud CLIPPER_CONVEX_SECRET=... \
  node tools/scripts/clipper/backfill-cuts.mjs --visibility public --limit 20 --dry-run
```

`FFMPEG_PATH` and `FFPROBE_PATH` default to `ffmpeg` and `ffprobe` on the `PATH`.
