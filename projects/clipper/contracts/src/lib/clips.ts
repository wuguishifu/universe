import { z } from 'zod';

/**
 * Each clip is sent to Gemini as a small proxy, which clipper-service has the ffmpeg worker make
 * from the original to this spec.
 */
export const PROXY = {
  /** The proxy's frame rate, so the most `fps` a run can ask for. */
  fps: 4,
  /**
   * Proxies are sent inline, as base64 (a third bigger), and Gemini takes up to 100MB of that per
   * request. 18MB becomes 24MB, so this keeps requests small rather than just under the limit.
   */
  maxBytes: 18 * 1024 * 1024,
  contentType: 'video/mp4',
};

/** Long enough for any clip whose proxy fits PROXY.maxBytes at a watchable bitrate. */
export const MAX_CLIP_DURATION_SEC = 15 * 60;

/** Clips per page when rerunning a run's clips. */
export const MAX_CLIPS_PER_REQUEST = 500;

/**
 * A CRC64-NVME, base64 of its 8 bytes: the value of S3's x-amz-checksum-crc64nvme header. With a
 * size, how an upload of the same file finds its clip.
 */
export const crc64nvmeSchema = z
  .string()
  .regex(/^[A-Za-z0-9+/]{11}=$/, 'Expected a base64 CRC64-NVME');

/** A clip's proxy, made by the pipeline. */
export function createProxyS3Key(clipId: string) {
  return `proxies/${clipId}.mp4`;
}

/**
 * Where a recorder uploads the clip's proxy to be checked. Only what passes is copied to
 * `createDesktopProxyS3Key`, so what's read there is never what a recorder can still overwrite.
 */
export function createProxyUploadS3Key(clipId: string) {
  return `proxies/${clipId}.upload.mp4`;
}

/**
 * A recorder's proxy that passed its checks: its own key, so it and the pipeline's ffmpeg step
 * (`createProxyS3Key`) never write over each other.
 */
export function createDesktopProxyS3Key(clipId: string) {
  return `proxies/${clipId}.desktop.mp4`;
}

/**
 * The original recording, uploaded for the pipeline to proxy and cut: always as a multipart upload,
 * in parts of `partBytes` (the last one shorter), so an upload that's cut off resumes where it was.
 */
export const RAW = {
  contentType: 'video/mp4',
  maxBytes: 5 * 1024 * 1024 * 1024,
  /** Every part but the last. S3 wants at least 5 MiB. */
  partBytes: 16 * 1024 * 1024,
};

/** How many parts an original of `sizeBytes` is uploaded in. */
export function rawPartCount(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / RAW.partBytes));
}

/** The size of part `partNumber` (1-based) of an original of `sizeBytes`. */
export function rawPartBytes(sizeBytes: number, partNumber: number): number {
  return Math.min(RAW.partBytes, sizeBytes - (partNumber - 1) * RAW.partBytes);
}

export function createRawS3Key(clipId: string) {
  return `raw/${clipId}.mp4`;
}

/** A frame of the original, which the recorder uploads next to it. */
export function createRawThumbnailS3Key(clipId: string) {
  return `raw/${clipId}.jpg`;
}

/** A moment cut out of a recording. Per run, so reprocessing with other options keeps the old cuts. */
export function createCutS3Key(clipId: string, runId: string, index: number) {
  return `cuts/${clipId}/${runId}/${index}.mp4`;
}

/** A cut's thumbnail, next to the cut. */
export function createCutThumbnailS3Key(
  clipId: string,
  runId: string,
  index: number,
) {
  return `cuts/${clipId}/${runId}/${index}.jpg`;
}

/** A cut's small copy for link previews to play inline (Discord's are slow to load large files). */
export function createCutEmbedS3Key(
  clipId: string,
  runId: string,
  index: number,
) {
  return `cuts/${clipId}/${runId}/${index}-embed.mp4`;
}
