// A clip used to be identified by its original's SHA-256, with its proxy's place in top-level
// `bucket`/`key` and Medal's IDs beside them. It's identified by `_id` now, with those kept in
// `legacy` and `proxy`, and nothing reads or writes the old fields. This is the copy migration's
// logic (migrations.ts), kept until the old fields are dropped. Types only, so the tests can
// import this file without Convex's runtime.
import type { Doc } from '../_generated/dataModel';

type Clip = Doc<'clipperClips'>;

/** The fields the copy reads, so any clip-shaped object will do. */
type ClipFields = Pick<
  Clip,
  'sha256' | 'bucket' | 'key' | 'fileId' | 'fileGuid' | 'legacy' | 'proxy'
>;

/**
 * What an old-shape clip needs patched to have the new shape: `legacy` and `proxy` copied from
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
  return {
    ...(clip.legacy === undefined && {
      legacy: {
        sha256: clip.sha256,
        ...(clip.fileId !== undefined && { fileId: clip.fileId }),
        ...(clip.fileGuid !== undefined && { fileGuid: clip.fileGuid }),
      },
    }),
    ...(clip.proxy === undefined && {
      proxy: { bucket: clip.bucket, key: clip.key },
    }),
  };
}
