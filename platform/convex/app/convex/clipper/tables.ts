import { defineTable } from 'convex/server';
import { v } from 'convex/values';

import {
  clipJobState,
  outcome,
  pipeline,
  runCounts,
  runOptions,
  runSource,
  s3Object,
  tokenUsage,
} from './validators';

export const clipperTables = {
  /**
   * A clip. Its proxy is what gets analyzed. It's moving from being identified by its original's
   * SHA-256 to its `_id`: until every reader has moved, the old top-level `sha256`, `bucket`,
   * `key`, `fileId` and `fileGuid` are written alongside `legacy` and `proxy` (see legacy.ts).
   */
  clipperClips: defineTable({
    /** Old shape: the original's SHA-256, now also in `legacy`. */
    sha256: v.optional(v.string()),
    /** Old shape: where the proxy is, now also in `proxy`. */
    bucket: v.optional(v.string()),
    key: v.optional(v.string()),
    /** Old shape: Medal's IDs, now also in `legacy`. */
    fileId: v.optional(v.string()),
    fileGuid: v.optional(v.string()),

    durationSec: v.number(),
    /** Where the original was when it was last submitted. */
    originalPath: v.string(),
    game: v.optional(v.string()),
    /** The recording time, in the recording PC's local time (no offset). */
    recordedAt: v.optional(v.string()),
    /** Who uploaded it. None for clips from clipper's own scripts. */
    userId: v.optional(v.id('users')),
    /** The original's CRC64-NVME, base64 (S3's x-amz-checksum-crc64nvme); its content key. */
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
    /** The original, when it was uploaded for the pipeline. */
    raw: v.optional(s3Object),
    /** Its latest time through the pipeline: the stage it's at, and its cuts once it's done. */
    pipeline: v.optional(pipeline),
  })
    .index('by_sha256', ['sha256'])
    .index('by_user', ['userId'])
    .index('by_user_checksum', ['userId', 'checksumCrc64nvme']),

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
    /** Old shape: a copy of the clip's SHA-256, written but never read. */
    sha256: v.optional(v.string()),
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
