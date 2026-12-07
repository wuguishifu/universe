import { v, type Infer } from 'convex/values';

// Mirrors of projects/clipper/contracts' zod schemas, which clipper-service validates requests
// against before they get here. Kept separate so the Convex bundle doesn't pull in the contracts'
// Node dependencies; clipper-service passing contract types to these functions keeps them in step.

/** A clip's original and what's known about it, as a new clip is made with. */
export const clipFields = v.object({
  /** The original's CRC64-NVME, base64 (S3's x-amz-checksum-crc64nvme). */
  checksumCrc64nvme: v.string(),
  sizeBytes: v.number(),
  durationSec: v.number(),
  originalPath: v.string(),
  game: v.optional(v.string()),
  recordedAt: v.optional(v.string()),
});

/** RunOptions after defaults are applied. */
export const runOptions = v.object({
  model: v.string(),
  media: v.union(v.literal('video'), v.literal('audio')),
  mediaResolution: v.union(
    v.literal('low'),
    v.literal('medium'),
    v.literal('high'),
  ),
  fps: v.number(),
  tailSeconds: v.optional(v.number()),
  thinkingLevel: v.union(
    v.literal('minimal'),
    v.literal('low'),
    v.literal('medium'),
    v.literal('high'),
  ),
  instructions: v.optional(v.string()),
});

export const runSource = v.union(v.literal('manual'), v.literal('auto'));

export const segment = v.object({
  startSec: v.number(),
  endSec: v.number(),
  title: v.string(),
  category: v.union(
    v.literal('funny'),
    v.literal('clutch'),
    v.literal('skill'),
    v.literal('fail'),
    v.literal('chaos'),
    v.literal('other'),
  ),
  confidence: v.number(),
  reasoning: v.string(),
});

/** Every category a segment can be in, in the order the clips site lists them. */
export const CUT_CATEGORIES: readonly Infer<typeof segment.fields.category>[] =
  segment.fields.category.members.map((member) => member.value);

export const outcome = v.union(
  v.object({ status: v.literal('found'), segments: v.array(segment) }),
  v.object({ status: v.literal('not_found'), reason: v.string() }),
);

export const tokenUsage = v.object({
  input: v.number(),
  audioInput: v.number(),
  output: v.number(),
  thinking: v.number(),
});

export const clipJobState = v.union(
  v.literal('queued'),
  v.literal('processing'),
  v.literal('done'),
  v.literal('failed'),
  v.literal('cancelled'),
);
export type ClipJobState = Infer<typeof clipJobState>;

export const runCounts = v.object({
  queued: v.number(),
  processing: v.number(),
  done: v.number(),
  failed: v.number(),
  cancelled: v.number(),
});
export type RunCounts = Infer<typeof runCounts>;

/** Where a recording is in the pipeline (PIPELINE_STAGES in the contracts). */
export const pipelineStage = v.union(
  v.literal('proxying'),
  v.literal('analyzing'),
  v.literal('cutting'),
  v.literal('ready'),
  v.literal('nothing_found'),
  v.literal('failed'),
  v.literal('cancelled'),
);
export type PipelineStage = Infer<typeof pipelineStage>;

export const s3Object = v.object({
  bucket: v.string(),
  key: v.string(),
  sizeBytes: v.number(),
});

/** An object in S3, by where it is. */
export const s3Location = v.object({ bucket: v.string(), key: v.string() });

/**
 * A cut's small copy for link previews to play inline, by where it is and its probed size. Its
 * width and height are what previews say they play, so an embed whose size isn't known isn't saved.
 */
export const cutEmbed = v.object({
  bucket: v.string(),
  key: v.string(),
  sizeBytes: v.number(),
  width: v.number(),
  height: v.number(),
});

/** A cut file, as clipper-service's finalize job reports it. */
export const cutFile = v.object({
  /** The segment's place in the clip job's outcome. */
  index: v.number(),
  bucket: v.string(),
  key: v.string(),
  sizeBytes: v.number(),
  durationSec: v.optional(v.number()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  /**
   * Missing from a cut made before cuts had thumbnails; it points where one would be, as cuts
   * whose files are uploaded separately do.
   */
  thumbnail: v.optional(s3Location),
  /** Missing from a cut made before cuts had embeds. */
  embed: v.optional(cutEmbed),
});

/** A cut file with its segment, as clips listed `pipeline.cuts` before cuts got their own table. */
export const cut = v.object({
  index: v.number(),
  bucket: v.string(),
  key: v.string(),
  sizeBytes: v.number(),
  durationSec: v.optional(v.number()),
  startSec: v.number(),
  endSec: v.number(),
  title: v.string(),
  category: segment.fields.category,
  confidence: v.number(),
});

/** Who can open a cut's share page and play it: only its owner, or anyone with the link. */
export const cutVisibility = v.union(v.literal('private'), v.literal('public'));
export type CutVisibility = Infer<typeof cutVisibility>;

export const pipeline = v.object({
  /** The clip job (in an 'auto' run) it went through with. */
  clipJobId: v.id('clipperClipJobs'),
  runId: v.id('clipperRuns'),
  stage: pipelineStage,
  /** When stage is 'failed'. */
  error: v.optional(v.string()),
  /** The stage it failed in. */
  failedAt: v.optional(pipelineStage),
  /**
   * Never written: cuts are in clipperCuts, and the moveCutsToTable migration (migrations.ts)
   * moves any still here. Dropped once it has run everywhere.
   */
  cuts: v.optional(v.array(cut)),
  updatedAt: v.number(),
});

/** A cut as its owner's clip lists it: cutSchema in the clipper contracts. */
export const listedCut = v.object({
  cutId: v.string(),
  index: v.number(),
  startSec: v.number(),
  endSec: v.number(),
  title: v.string(),
  category: segment.fields.category,
  confidence: v.number(),
  bucket: v.string(),
  key: v.string(),
  sizeBytes: v.number(),
  durationSec: v.optional(v.number()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
});

/**
 * A clip as its owner sees it: clipStatusSchema in the clipper contracts (what GET
 * /api/clips/:clipId returns), so the desktop app reads both with one type.
 */
export const clipStatus = v.object({
  clipId: v.string(),
  checksumCrc64nvme: v.optional(v.string()),
  durationSec: v.number(),
  game: v.optional(v.string()),
  recordedAt: v.optional(v.string()),
  pipeline: v.optional(
    v.object({
      stage: pipelineStage,
      clipJobId: v.string(),
      runId: v.string(),
      error: v.optional(v.string()),
      failedAt: v.optional(pipelineStage),
      cuts: v.array(listedCut),
      /** ISO 8601. */
      updatedAt: v.string(),
    }),
  ),
});
