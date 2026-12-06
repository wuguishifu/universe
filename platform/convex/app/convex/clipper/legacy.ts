// A clip used to be identified by its original's SHA-256, with its proxy's place in top-level
// `bucket`/`key` and Medal's IDs beside them. It's moving to `_id` as its identity, with those
// kept in `legacy` and `proxy`. Until every reader has moved, clips carry both: these helpers
// read whichever a clip has, and work out what an old-shape clip is missing. Types only, so the
// tests can import this file without Convex's runtime.
import type { Doc } from '../_generated/dataModel';

type Clip = Doc<'clipperClips'>;

/** The fields these helpers read, so any clip-shaped object will do. */
type ClipFields = Pick<
  Clip,
  'sha256' | 'bucket' | 'key' | 'fileId' | 'fileGuid' | 'legacy' | 'proxy'
> & { _id: string };

/** The legacy identity a clip came in with: the hash, and Medal's IDs. */
export type LegacyClip = NonNullable<Clip['legacy']>;

/**
 * A clip's legacy fields, from the old top-level ones or the new `legacy` and `proxy`. Every clip
 * made before the move has them; one without is a bug in whatever made it.
 */
export function legacyFields(clip: ClipFields): {
  sha256: string;
  bucket: string;
  key: string;
  fileId?: string;
  fileGuid?: string;
} {
  const sha256 = clip.sha256 ?? clip.legacy?.sha256;
  const bucket = clip.bucket ?? clip.proxy?.bucket;
  const key = clip.key ?? clip.proxy?.key;
  if (sha256 === undefined || bucket === undefined || key === undefined) {
    throw new Error(`clip ${clip._id} has no SHA-256 or proxy`);
  }
  const fileId = clip.fileId ?? clip.legacy?.fileId;
  const fileGuid = clip.fileGuid ?? clip.legacy?.fileGuid;
  return {
    sha256,
    bucket,
    key,
    ...(fileId !== undefined && { fileId }),
    ...(fileGuid !== undefined && { fileGuid }),
  };
}

/** The new-shape fields for the old-shape ones given, as written alongside them. */
export function newShape(clip: {
  sha256: string;
  bucket: string;
  key: string;
  fileId?: string;
  fileGuid?: string;
}): { legacy: LegacyClip; proxy: { bucket: string; key: string } } {
  return {
    legacy: {
      sha256: clip.sha256,
      ...(clip.fileId !== undefined && { fileId: clip.fileId }),
      ...(clip.fileGuid !== undefined && { fileGuid: clip.fileGuid }),
    },
    proxy: { bucket: clip.bucket, key: clip.key },
  };
}

/**
 * What an existing clip needs patched to have the new shape too: `legacy` and `proxy` copied from
 * its old fields, where it has them and doesn't have these yet. Nothing for a clip that's done.
 */
export function newShapePatch(
  clip: ClipFields,
): Partial<Pick<Clip, 'legacy' | 'proxy'>> {
  if (
    clip.sha256 === undefined ||
    clip.bucket === undefined ||
    clip.key === undefined
  ) {
    return {};
  }
  const shape = newShape({
    sha256: clip.sha256,
    bucket: clip.bucket,
    key: clip.key,
    ...(clip.fileId !== undefined && { fileId: clip.fileId }),
    ...(clip.fileGuid !== undefined && { fileGuid: clip.fileGuid }),
  });
  return {
    ...(clip.legacy === undefined && { legacy: shape.legacy }),
    ...(clip.proxy === undefined && { proxy: shape.proxy }),
  };
}
