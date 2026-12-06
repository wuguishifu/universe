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

/** The original recording, uploaded whole for the pipeline to proxy and cut. */
export const RAW = {
  contentType: 'video/mp4',
  /** The most one presigned PUT can upload. */
  maxBytes: 5 * 1024 * 1024 * 1024,
};

export function createRawS3Key(clipId: string) {
  return `raw/${clipId}.mp4`;
}

/** A moment cut out of a recording. Per run, so reprocessing with other options keeps the old cuts. */
export function createCutS3Key(clipId: string, runId: string, index: number) {
  return `cuts/${clipId}/${runId}/${index}.mp4`;
}
