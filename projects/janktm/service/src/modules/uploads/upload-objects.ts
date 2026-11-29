// No imports, so the spec can run this file on Node's type stripping.

/**
 * Where an upload's original goes in the originals bucket. `.uploads/` is hidden, so the import
 * scan never lists it (`splitKey` skips hidden segments); the upload's ID keeps two phones'
 * IMG_0001.HEIC apart. Convex has already cleaned the file name (no slashes, no leading dot).
 */
export function uploadedOriginalKey({
  albumId,
  uploadId,
  fileName,
}: {
  albumId: string;
  uploadId: string;
  fileName: string;
}): string {
  return `.uploads/${albumId}/${uploadId}/${fileName}`;
}

/**
 * `attachment` with an ASCII fallback name and the real one as RFC 5987 `filename*`, stored on the
 * original: Garage ignores `response-content-disposition`, so downloads rely on the object's own.
 */
export function attachmentDisposition(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
