// A clip used to be identified by its original's SHA-256, with its proxy's place in top-level
// `bucket`/`key` and Medal's IDs beside them. It's identified by `_id` now, with those kept in
// `legacy` and `proxy`, and nothing reads or writes the old fields. This is the logic of the
// migration that drops them (migrations.ts), kept until they're gone from the schema. Types only,
// so the tests can import this file without Convex's runtime.
import type { Doc } from '../_generated/dataModel';

type Clip = Doc<'clipperClips'>;

/** The old top-level fields. */
const OLD_FIELDS = ['sha256', 'bucket', 'key', 'fileId', 'fileGuid'] as const;

/** The fields the migration reads, so any clip-shaped object will do. */
type ClipFields = Pick<Clip, (typeof OLD_FIELDS)[number] | 'legacy' | 'proxy'>;

type OldFieldsPatch = Partial<Pick<Clip, 'legacy' | 'proxy'>> & {
  [K in (typeof OLD_FIELDS)[number]]?: undefined;
};

/**
 * What an old-shape clip needs patched to drop its old fields: `legacy` and `proxy` copied from
 * them first, where it doesn't have these yet (a deployment the copy never ran on), then each old
 * field it has unset. Nothing for a clip that has none, so it's safe to run again.
 *
 * @throws for a clip with old fields that can't be kept (Medal IDs with no `sha256` for `legacy`,
 * or half of `bucket`/`key` with no `proxy`), rather than lose them. The old schema required
 * `sha256`, `bucket` and `key`, so there shouldn't be any.
 */
export function dropOldFieldsPatch(clip: ClipFields): OldFieldsPatch {
  const present = OLD_FIELDS.filter((field) => clip[field] !== undefined);
  if (present.length === 0) return {};
  const { sha256, bucket, key, fileId, fileGuid } = clip;
  const keepsLegacy = clip.legacy !== undefined || sha256 !== undefined;
  if (!keepsLegacy && (fileId !== undefined || fileGuid !== undefined)) {
    throw new Error('A clip has Medal IDs but no sha256 to keep them with');
  }
  const keepsProxy =
    clip.proxy !== undefined || (bucket !== undefined && key !== undefined);
  if (!keepsProxy && (bucket !== undefined || key !== undefined)) {
    throw new Error('A clip has only one of bucket and key, and no proxy');
  }
  return {
    ...(clip.legacy === undefined &&
      sha256 !== undefined && {
        legacy: {
          sha256,
          ...(fileId !== undefined && { fileId }),
          ...(fileGuid !== undefined && { fileGuid }),
        },
      }),
    ...(clip.proxy === undefined &&
      bucket !== undefined &&
      key !== undefined && { proxy: { bucket, key } }),
    ...Object.fromEntries(present.map((field) => [field, undefined])),
  };
}
