import { z } from 'zod';

import { sha256Schema } from './clips';
import { CLIP_CATEGORIES } from './outcome';

/**
 * Where a recording is in the pipeline: proxied, analyzed, then its moments cut out. The last four
 * are final.
 */
export const PIPELINE_STAGES = [
  'proxying',
  'analyzing',
  'cutting',
  'ready',
  'nothing_found',
  'failed',
  'cancelled',
] as const;
export const pipelineStageSchema = z.enum(PIPELINE_STAGES);
export type PipelineStage = z.infer<typeof pipelineStageSchema>;

/**
 * The longest recording the pipeline takes: its proxy has to fit Gemini's inline limit at a
 * watchable bitrate.
 */
export const MAX_PIPELINE_CLIP_DURATION_SEC = 10 * 60;

/** A recording whose original is uploaded (POST /api/clips/raw-upload-url), to send through. */
export const processClipSchema = z.object({
  /** Of the original file: the clip's identity, and where its upload went. */
  sha256: sha256Schema,
  durationSec: z.number().positive().max(MAX_PIPELINE_CLIP_DURATION_SEC),
  /** Where the original is on the machine that recorded it. */
  originalPath: z.string().min(1).max(1024),
  /** What was recorded, e.g. the window's title. */
  game: z.string().min(1).max(200).optional(),
  /** When, in the recording PC's local time (no offset), e.g. "2026-01-04T20:36:37.101". */
  recordedAt: z.string().max(64).optional(),
});
export type ProcessClip = z.infer<typeof processClipSchema>;

/** One moment, cut out of the original. */
export const cutSchema = z.object({
  /** The segment's place in the clip job's outcome. */
  index: z.number().int(),
  /** Of the moment in the original; the cut has a little padding either side. */
  startSec: z.number(),
  endSec: z.number(),
  title: z.string(),
  category: z.enum(CLIP_CATEGORIES),
  confidence: z.number(),
  bucket: z.string(),
  key: z.string(),
  sizeBytes: z.number(),
  durationSec: z.number().optional(),
});
export type Cut = z.infer<typeof cutSchema>;

/** A clip as GET /api/clips/:sha256 returns it. */
export const clipStatusSchema = z.object({
  sha256: z.string(),
  durationSec: z.number(),
  game: z.string().optional(),
  recordedAt: z.string().optional(),
  /** Missing for clips that were only ever in manual runs. */
  pipeline: z
    .object({
      stage: pipelineStageSchema,
      clipJobId: z.string(),
      runId: z.string(),
      /** When stage is 'failed'. */
      error: z.string().optional(),
      /** The stage it failed in. */
      failedAt: pipelineStageSchema.optional(),
      /** When stage is 'ready'. */
      cuts: cutSchema.array(),
      updatedAt: z.iso.datetime(),
    })
    .optional(),
});
export type ClipStatus = z.infer<typeof clipStatusSchema>;
