import { z } from 'zod';

import { crc64nvmeSchema, PROXY, RAW } from './clips';
import { originalStatusSchema } from './originals';
import { CLIP_CATEGORIES } from './outcome';

/**
 * Where a recording is in the pipeline: proxied, analyzed, then its moments cut out. Moments found
 * before its original is uploaded wait for it in 'awaiting_original'. The last four are final.
 */
export const PIPELINE_STAGES = [
  'proxying',
  'analyzing',
  'awaiting_original',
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

/**
 * A recording to upload and send through the pipeline (POST /api/clips). The same file again (the
 * same checksum and size) finds the clip it made.
 */
export const createClipSchema = z.object({
  /** The original's CRC64-NVME. */
  checksumCrc64nvme: crc64nvmeSchema,
  /** The original's size, which decides its parts (rawPartCount, rawPartBytes). */
  sizeBytes: z.number().int().positive().max(RAW.maxBytes),
  durationSec: z.number().positive().max(MAX_PIPELINE_CLIP_DURATION_SEC),
  /** Where the original is on the machine that recorded it. */
  originalPath: z.string().min(1).max(1024),
  /** What was recorded, e.g. the window's title. */
  game: z.string().min(1).max(200).optional(),
  /** When, in the recording PC's local time (no offset), e.g. "2026-01-04T20:36:37.101". */
  recordedAt: z.iso.datetime({ local: true }).optional(),
});
export type CreateClip = z.infer<typeof createClipSchema>;

/** How a clip's original is uploaded: in `partCount` parts of `partBytes` (the last one shorter). */
const partLayout = {
  partBytes: z.number().int(),
  partCount: z.number().int(),
};

/** The most clips GET /api/clips/recent returns. */
export const MAX_RECENT_CLIPS = 50;

/** What POST /api/clips returns. */
export const createdClipSchema = z.object({
  clipId: z.string(),
  /** Whether the original is already uploaded, so there's nothing to upload. */
  uploaded: z.boolean(),
  ...partLayout,
});
export type CreatedClip = z.infer<typeof createdClipSchema>;

/** What GET /api/clips/:clipId/parts returns: the original's upload, as S3 has it. */
export const uploadPartsSchema = z.object({
  uploaded: z.boolean(),
  ...partLayout,
  /** The parts S3 has, in order. Upload the rest. */
  parts: z
    .object({
      partNumber: z.number().int(),
      sizeBytes: z.number().int(),
      checksumCrc64nvme: z.string().optional(),
    })
    .array(),
});
export type UploadParts = z.infer<typeof uploadPartsSchema>;

/** The most parts one POST /api/clips/:clipId/parts signs. */
export const MAX_SIGNED_PARTS = 64;

/** POST /api/clips/:clipId/parts: the parts to sign URLs for, each with its CRC64-NVME. */
export const signPartsSchema = z.object({
  parts: z
    .object({
      partNumber: z.number().int().positive(),
      checksumCrc64nvme: crc64nvmeSchema,
    })
    .array()
    .min(1)
    .max(MAX_SIGNED_PARTS),
});
export type SignParts = z.infer<typeof signPartsSchema>;

/** What POST /api/clips/:clipId/parts returns. */
export const signedPartsSchema = z.object({
  /**
   * PUT each part's bytes to `url` with `headers`. The URL only takes exactly the part's size, and
   * S3 refuses a body that doesn't match its checksum.
   */
  parts: z
    .object({
      partNumber: z.number().int(),
      url: z.string(),
      headers: z.record(z.string(), z.string()),
    })
    .array(),
  expiresInSec: z.number(),
});
export type SignedParts = z.infer<typeof signedPartsSchema>;

/** POST /api/clips/:clipId/process sent the clip through the pipeline (202). */
export const processingClipSchema = z.object({
  status: z.literal('processing'),
  clipJobId: z.string(),
  runId: z.string(),
  stage: pipelineStageSchema,
  /** Whether this request started it, rather than finding it already going or done. */
  queued: z.boolean(),
});

/**
 * POST /api/clips/:clipId/process didn't send the clip through the pipeline, since its owner has
 * AI clips off, or auto detected it before it was ever sent (200). Its original stays uploaded, for
 * its owner to cut by hand.
 */
export const aiDisabledClipSchema = z.object({
  status: z.literal('ai_disabled'),
});

/** What POST /api/clips/:clipId/process returns: either way, the clip has been sent. */
export const processedClipSchema = z.discriminatedUnion('status', [
  processingClipSchema,
  aiDisabledClipSchema,
]);
export type ProcessedClip = z.infer<typeof processedClipSchema>;

/**
 * The version of the proxy spec a recorder makes its proxy to (GET /api/clips/:clipId/proxy). A
 * proxy uploaded for another version is refused, and the pipeline makes its own.
 */
export const PROXY_SPEC_VERSION = 1;

/**
 * How to make a clip's proxy for Gemini (GET /api/clips/:clipId/proxy): the same spec the
 * pipeline's ffmpeg step encodes to, with the video bitrate worked out for the clip's length. It
 * must start at the original's first frame (0s), since moments found in it are cut from the
 * original at the same times.
 */
export const proxySpecSchema = z.object({
  version: z.number().int(),
  /** Scaled down to fit, keeping the aspect ratio, with even dimensions; never up. */
  maxWidth: z.number().int(),
  maxHeight: z.number().int(),
  fps: z.number().int(),
  /** Frames between keyframes. */
  gop: z.number().int(),
  /** H.264 (Main), at about this bitrate, peaking at `maxVideoKbps`. */
  videoKbps: z.number().int(),
  maxVideoKbps: z.number().int(),
  /** AAC, mono, of the original's first audio track only; none if it has none. */
  audioKbps: z.number().int(),
  /** The most an upload can be. */
  maxBytes: z.number().int(),
  contentType: z.string(),
});
export type ProxySpec = z.infer<typeof proxySpecSchema>;

/** POST /api/clips/:clipId/proxy: the size of the proxy to upload, and its spec's version. */
export const signProxySchema = z.object({
  sizeBytes: z.number().int().positive().max(PROXY.maxBytes),
  version: z.number().int().positive(),
});
export type SignProxy = z.infer<typeof signProxySchema>;

export const signedProxySchema = z.object({
  /** PUT the MP4's bytes here, with `headers`. */
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  expiresInSec: z.number().int(),
});
export type SignedProxy = z.infer<typeof signedProxySchema>;

/**
 * POST /api/clips/:clipId/proxy/complete: the uploaded proxy passed its checks (200), and whether
 * that started the clip's analysis (it does when its owner has AI clips on). Upload the original
 * and process it as usual either way. A proxy that fails its checks is refused (422) and removed,
 * and the pipeline makes its own.
 */
export const completedProxySchema = z.object({
  analyzing: z.boolean(),
});
export type CompletedProxy = z.infer<typeof completedProxySchema>;

/** POST /api/clips/:clipId/complete's 409 when the upload is missing parts. */
export const missingPartsSchema = z.object({
  /** The parts S3 doesn't have yet. */
  missingParts: z.number().int().array().optional(),
});

/** Every error's body, as far as the desktop app reads it. */
export const errorSchema = z.object({
  message: z.string(),
  data: missingPartsSchema.optional(),
});
export type ErrorBody = z.infer<typeof errorSchema>;

/** One moment, cut out of the original. */
export const cutSchema = z.object({
  /** The cut's own ID, which its share page (`/clips/<cutId>`) goes by. */
  cutId: z.string(),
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
  width: z.number().int().optional(),
  height: z.number().int().optional(),
});
export type Cut = z.infer<typeof cutSchema>;

/** A clip as GET /api/clips/:clipId returns it. */
export const clipStatusSchema = z.object({
  clipId: z.string(),
  /** Missing for clips from before originals were uploaded. */
  checksumCrc64nvme: z.string().optional(),
  durationSec: z.number(),
  game: z.string().optional(),
  recordedAt: z.string().optional(),
  /** Where its original is, for the editor; missing until it's uploaded. */
  original: originalStatusSchema.optional(),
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
