// No imports, so the spec can run this file on Node's type stripping.

/**
 * The objects a task may delete, of `objects`: an uploaded original (under `.uploads/` in the
 * originals bucket) or anything in the derived bucket. That's all a duplicate has, and everything
 * else in the originals bucket is an imported album, whose files must never go. `refused` are the
 * rest.
 */
type S3Location = { bucket: string; key: string };

export function partitionDeletable(
  objects: S3Location[],
  buckets: { originals: string; derived: string },
): { deletable: S3Location[]; refused: S3Location[] } {
  const deletable: S3Location[] = [];
  const refused: S3Location[] = [];
  for (const object of objects) {
    const ok =
      (object.bucket === buckets.originals &&
        object.key.startsWith('.uploads/')) ||
      object.bucket === buckets.derived;
    (ok ? deletable : refused).push(object);
  }
  return { deletable, refused };
}
