import { UnrecoverableError } from 'bullmq';

import type { FfmpegRequest } from '@platform/ffmpeg-contracts';
import {
  createCutEmbedS3Key,
  createCutS3Key,
  createCutThumbnailS3Key,
  type Segment,
} from '@projects/clipper-contracts';

import { cutRequest } from './pipeline-requests';

/**
 * The ffmpeg request that cuts a clip job's moments out of its original, next to it in S3.
 *
 * @throws UnrecoverableError if the clip has no uploaded original.
 */
export function pipelineCutRequest(
  clip: {
    clipId: string;
    durationSec: number;
    raw?: { bucket: string; key: string };
  },
  runId: string,
  segments: Segment[],
): FfmpegRequest {
  const { raw } = clip;
  if (!raw) {
    throw new UnrecoverableError(
      `Clip ${clip.clipId} has no uploaded original to cut`,
    );
  }
  return cutRequest({
    raw: { bucket: raw.bucket, key: raw.key },
    durationSec: clip.durationSec,
    segments,
    output: (index) => ({
      video: {
        bucket: raw.bucket,
        key: createCutS3Key(clip.clipId, runId, index),
      },
      thumbnail: {
        bucket: raw.bucket,
        key: createCutThumbnailS3Key(clip.clipId, runId, index),
      },
      embed: {
        bucket: raw.bucket,
        key: createCutEmbedS3Key(clip.clipId, runId, index),
      },
    }),
  });
}
