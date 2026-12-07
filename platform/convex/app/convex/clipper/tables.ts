import { defineTable } from 'convex/server';
import { v } from 'convex/values';

import {
  clipJobState,
  cutEmbed,
  cutVisibility,
  outcome,
  pipeline,
  runCounts,
  runOptions,
  runSource,
  s3Location,
  s3Object,
  segment,
  tokenUsage,
} from './validators';

export const clipperTables = {
  /**
   * A clip, identified by its `_id`: a recording whose original is uploaded, proxied, analyzed and
   * cut. Clips from before then have no original or checksum, only `legacy` and `proxy`.
   */
  clipperClips: defineTable({
    durationSec: v.number(),
    /** Where the original was when it was last submitted. */
    originalPath: v.string(),
    game: v.optional(v.string()),
    /** The recording time, in the recording PC's local time (no offset). */
    recordedAt: v.optional(v.string()),
    /** Who uploaded it. None for clips from clipper's own API token. */
    userId: v.optional(v.id('users')),
    /**
     * The original's CRC64-NVME, base64 (S3's x-amz-checksum-crc64nvme). With `sizeBytes`, how an
     * owner's upload of the same file finds its clip. Every clip made since has one.
     */
    checksumCrc64nvme: v.optional(v.string()),
    /** The original's size. */
    sizeBytes: v.optional(v.number()),
    /** Where the proxy is. */
    proxy: v.optional(v.object({ bucket: v.string(), key: v.string() })),
    /**
     * What a clip from before clips had owners and checksums came in with: the hash it was
     * known by, and Medal's IDs, to find the original by when it's uploaded.
     */
    legacy: v.optional(
      v.object({
        sha256: v.string(),
        fileId: v.optional(v.string()),
        fileGuid: v.optional(v.string()),
      }),
    ),
    /** The original, once its upload is complete. */
    raw: v.optional(s3Object),
    /** The original's multipart upload, while it's going: S3's ID for it. */
    upload: v.optional(
      v.object({ uploadId: v.string(), startedAt: v.number() }),
    ),
    /** Its latest time through the pipeline: the stage it's at, and its cuts once it's done. */
    pipeline: v.optional(pipeline),
  })
    .index('by_user', ['userId'])
    .index('by_user_checksum', ['userId', 'checksumCrc64nvme']),

  /**
   * A moment cut out of a clip: one per segment of the clip job that found it. A clip's current
   * cuts are its latest finished clip job's; a newer one supersedes them, but they stay, so links
   * to them keep working.
   */
  clipperCuts: defineTable({
    clipId: v.id('clipperClips'),
    clipJobId: v.id('clipperClipJobs'),
    runId: v.id('clipperRuns'),
    /** The segment's place in the clip job's outcome. */
    index: v.number(),
    /** The clip's, copied so a user's cuts list from one index. */
    userId: v.optional(v.id('users')),
    game: v.optional(v.string()),
    recordedAt: v.optional(v.string()),
    /** Of the moment in the original; the cut has a little padding either side. */
    startSec: v.number(),
    endSec: v.number(),
    title: v.string(),
    category: segment.fields.category,
    confidence: v.number(),
    video: s3Location,
    thumbnail: s3Location,
    /**
     * Of the video, from probing it once it's made. Missing for cuts made from old runs' results,
     * whose files are uploaded separately.
     */
    sizeBytes: v.optional(v.number()),
    durationSec: v.optional(v.number()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    /**
     * The small copy link previews play, since Discord struggles to load the cut itself. Missing
     * for cuts made before there were embeds (previews play the cut), and for files uploaded
     * separately until they're backfilled.
     */
    embed: v.optional(cutEmbed),
    visibility: cutVisibility,
    /**
     * Goes up whenever visibility changes. Share links carry it (`?v=`), so a link copied after a
     * change is one Discord hasn't cached a preview of.
     */
    visibilityVersion: v.number(),
    /** When a newer clip job's cuts replaced these. */
    supersededAt: v.optional(v.number()),
  })
    .index('by_clip_job_index', ['clipJobId', 'index'])
    .index('by_clip', ['clipId'])
    .index('by_user_current_recorded', [
      'userId',
      'supersededAt',
      'recordedAt',
    ]),

  /** A user's clipper settings. A user without a row has the defaults (DEFAULT_CLIPPER_SETTINGS). */
  clipperSettings: defineTable({
    userId: v.id('users'),
    /** What their new cuts start as. */
    defaultCutVisibility: cutVisibility,
  }).index('by_user', ['userId']),

  /** A batch of clips analyzed with the same options. */
  clipperRuns: defineTable({
    label: v.optional(v.string()),
    source: runSource,
    options: runOptions,
    /** clipper-service's PROMPT_VERSION when the run was created. */
    promptVersion: v.number(),
    /** 'finished' once nothing is queued or processing; adding clips makes it 'running' again. */
    status: v.union(
      v.literal('running'),
      v.literal('finished'),
      v.literal('cancelled'),
    ),
    /** How many of the run's clip jobs are in each state. */
    counts: runCounts,
    /** Of the done clip jobs, how many found something. */
    found: v.number(),
    /** Every Gemini call the run made, including attempts that failed. */
    spendUsd: v.number(),
    finishedAt: v.optional(v.number()),
  }).index('by_source', ['source']),

  /** One clip analyzed in one run. */
  clipperClipJobs: defineTable({
    runId: v.id('clipperRuns'),
    clipId: v.id('clipperClips'),
    state: clipJobState,
    /** Attempts started, including the current one. */
    attempts: v.number(),
    /** When state is 'done'. */
    outcome: v.optional(outcome),
    /** The last attempt's error, while retrying or once 'failed'. */
    error: v.optional(v.string()),
    /** Summed over every attempt. */
    usage: tokenUsage,
    costUsd: v.number(),
    /** Of the attempt that finished it, from starting to the answer. */
    latencyMs: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
  })
    .index('by_run_state', ['runId', 'state'])
    .index('by_run_clip', ['runId', 'clipId'])
    .index('by_clip', ['clipId'])
    .index('by_state_started', ['state', 'startedAt']),

  /** Gemini spend per UTC day, for CLIPPER_DAILY_SPEND_LIMIT_USD. */
  clipperDailySpend: defineTable({
    /** YYYY-MM-DD, UTC. */
    day: v.string(),
    spendUsd: v.number(),
  }).index('by_day', ['day']),
} as const;
