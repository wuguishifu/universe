// What a clipperCuts row holds, worked out from a clip, its clip job and one of the segments it
// found. Types only, so the tests can import this file without Convex's runtime.
import type { Infer } from 'convex/values';

import type { Doc } from '../_generated/dataModel';

import type {
  cutFile,
  CutVisibility,
  segment as segmentValidator,
} from './validators';

export type CutFields = Omit<Doc<'clipperCuts'>, '_id' | '_creationTime'>;

/**
 * Where a cut, its thumbnail and its embed go: createCutS3Key, createCutThumbnailS3Key and
 * createCutEmbedS3Key in the clipper contracts, which clipper-service writes them to.
 */
export function cutKeys(
  clipId: string,
  runId: string,
  index: number,
): { video: string; thumbnail: string; embed: string } {
  const base = `cuts/${clipId}/${runId}/${index}`;
  return {
    video: `${base}.mp4`,
    thumbnail: `${base}.jpg`,
    embed: `${base}-embed.mp4`,
  };
}

/**
 * The row for one segment. With `file`, the cut clipper-service made and probed; with `bucket`,
 * one whose files aren't made yet, at the keys clipper-service would have used.
 */
export function cutRow({
  clip,
  job,
  index,
  segment,
  visibility,
  made,
}: {
  clip: Pick<Doc<'clipperClips'>, '_id' | 'userId' | 'game' | 'recordedAt'>;
  job: Pick<Doc<'clipperClipJobs'>, '_id' | 'runId'>;
  index: number;
  /** Its reasoning isn't kept. */
  segment: Omit<Infer<typeof segmentValidator>, 'reasoning'> & {
    reasoning?: string;
  };
  visibility: CutVisibility;
  made: { file: Infer<typeof cutFile> } | { bucket: string };
}): CutFields {
  const { reasoning: _reasoning, ...moment } = segment;
  let files: Pick<
    CutFields,
    | 'video'
    | 'thumbnail'
    | 'sizeBytes'
    | 'durationSec'
    | 'width'
    | 'height'
    | 'embed'
  >;
  if ('file' in made) {
    const { file } = made;
    files = {
      video: { bucket: file.bucket, key: file.key },
      thumbnail: file.thumbnail ?? {
        bucket: file.bucket,
        key: cutKeys(clip._id, job.runId, index).thumbnail,
      },
      sizeBytes: file.sizeBytes,
      ...(file.durationSec !== undefined && { durationSec: file.durationSec }),
      ...(file.width !== undefined && { width: file.width }),
      ...(file.height !== undefined && { height: file.height }),
      ...(file.embed !== undefined && { embed: file.embed }),
    };
  } else {
    const keys = cutKeys(clip._id, job.runId, index);
    files = {
      video: { bucket: made.bucket, key: keys.video },
      thumbnail: { bucket: made.bucket, key: keys.thumbnail },
    };
  }
  return {
    clipId: clip._id,
    clipJobId: job._id,
    runId: job.runId,
    index,
    ...(clip.userId !== undefined && { userId: clip.userId }),
    ...(clip.game !== undefined && { game: clip.game }),
    ...(clip.recordedAt !== undefined && { recordedAt: clip.recordedAt }),
    ...moment,
    ...files,
    visibility,
    visibilityVersion: 0,
  };
}

/**
 * A cut as its owner's clip lists it (cutSchema in the clipper contracts), or null for one whose
 * file isn't made yet.
 */
export function toListedCut(cut: Doc<'clipperCuts'>) {
  if (cut.sizeBytes === undefined) return null;
  return {
    cutId: cut._id,
    index: cut.index,
    startSec: cut.startSec,
    endSec: cut.endSec,
    title: cut.title,
    category: cut.category,
    confidence: cut.confidence,
    bucket: cut.video.bucket,
    key: cut.video.key,
    sizeBytes: cut.sizeBytes,
    ...(cut.durationSec !== undefined && { durationSec: cut.durationSec }),
    ...(cut.width !== undefined && { width: cut.width }),
    ...(cut.height !== undefined && { height: cut.height }),
  };
}

/**
 * When Medal recorded a clip, from the timestamp Medal names its files with (local time, e.g.
 * `MedalTVARCRaiders20251223200619004.mp4`, or without milliseconds, sometimes with a `-<n>`
 * suffix), in the form `recordedAt` has: "2025-12-23T20:06:19.004". Undefined for any other name.
 */
export function medalRecordedAt(originalPath: string): string | undefined {
  const match = /MedalTV.*?(\d{14})(\d{3})?(?:-\d+)?\.mp4$/.exec(originalPath);
  const [, stamp, ms] = match ?? [];
  if (!stamp) return undefined;
  const [year, month, day, hour, minute, second] = [
    stamp.slice(0, 4),
    stamp.slice(4, 6),
    stamp.slice(6, 8),
    stamp.slice(8, 10),
    stamp.slice(10, 12),
    stamp.slice(12, 14),
  ];
  const recordedAt = `${year}-${month}-${day}T${hour}:${minute}:${second}${ms ? `.${ms}` : ''}`;
  // Date.parse reads a time without an offset as local time; it only has to be a real one.
  const parsed = new Date(recordedAt);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getMonth() + 1 !== Number(month) ||
    parsed.getDate() !== Number(day)
  ) {
    return undefined;
  }
  return recordedAt;
}
