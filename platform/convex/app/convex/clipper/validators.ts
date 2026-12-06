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

/** A cut file, as clipper-service's finalize job reports it. */
export const cutFile = v.object({
  /** The segment's place in the clip job's outcome. */
  index: v.number(),
  bucket: v.string(),
  key: v.string(),
  sizeBytes: v.number(),
  durationSec: v.optional(v.number()),
});

/** A cut file with its segment, so the clip has everything to show it. */
export const cut = v.object({
  ...cutFile.fields,
  startSec: v.number(),
  endSec: v.number(),
  title: v.string(),
  category: segment.fields.category,
  confidence: v.number(),
});

export const pipeline = v.object({
  /** The clip job (in an 'auto' run) it went through with. */
  clipJobId: v.id('clipperClipJobs'),
  runId: v.id('clipperRuns'),
  stage: pipelineStage,
  /** When stage is 'failed'. */
  error: v.optional(v.string()),
  /** The stage it failed in. */
  failedAt: v.optional(pipelineStage),
  /** When stage is 'ready'. */
  cuts: v.array(cut),
  updatedAt: v.number(),
});
