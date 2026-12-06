import { type Doc } from '@platform/convex-contracts';

/**
 * A clip's SHA-256, from its old top-level field or its new `legacy` (Convex's
 * clipper/legacy.ts). Clips are moving from being identified by it to their `_id`; until then,
 * every clip has one.
 */
export function clipSha256(
  clip: Pick<Doc<'clipperClips'>, '_id' | 'sha256' | 'legacy'>,
): string {
  const sha256 = clip.sha256 ?? clip.legacy?.sha256;
  if (sha256 === undefined) {
    throw new Error(`clip ${clip._id} has no SHA-256`);
  }
  return sha256;
}
